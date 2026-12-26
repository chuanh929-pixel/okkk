#import <Foundation/Foundation.h>
#include <atomic>
#include <condition_variable>
#include <limits.h>
#include <iostream>
#include <string.h>
#include <deque>
#include <mutex>
#include <streambuf>
#include <string>
#include <thread>

// main.cpp from upstream is renamed by build_ios_framework.sh.
extern int pikafish_engine_main(int argc, char* argv[]);

namespace {
class InputQueueBuffer final : public std::streambuf {
public:
    void push(const std::string& text) {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            for (char ch : text) queue_.push_back(ch);
        }
        ready_.notify_all();
    }

    void close() {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            closed_ = true;
        }
        ready_.notify_all();
    }

protected:
    int_type underflow() override {
        if (gptr() && gptr() < egptr()) return traits_type::to_int_type(*gptr());
        std::unique_lock<std::mutex> lock(mutex_);
        ready_.wait(lock, [&] { return !queue_.empty() || closed_; });
        if (queue_.empty()) return traits_type::eof();
        current_ = queue_.front();
        queue_.pop_front();
        setg(&current_, &current_, &current_ + 1);
        return traits_type::to_int_type(current_);
    }

private:
    std::mutex mutex_;
    std::condition_variable ready_;
    std::deque<char> queue_;
    bool closed_ = false;
    char current_ = 0;
};

class OutputQueueBuffer final : public std::streambuf {
public:
    std::string take() {
        std::lock_guard<std::mutex> lock(mutex_);
        std::string result;
        result.swap(data_);
        return result;
    }

protected:
    std::streamsize xsputn(const char* s, std::streamsize n) override {
        std::lock_guard<std::mutex> lock(mutex_);
        data_.append(s, static_cast<size_t>(n));
        if (data_.size() > 1024 * 1024) data_.erase(0, data_.size() - 512 * 1024);
        return n;
    }
    int_type overflow(int_type ch) override {
        if (traits_type::eq_int_type(ch, traits_type::eof())) return traits_type::not_eof(ch);
        const char c = traits_type::to_char_type(ch);
        xsputn(&c, 1);
        return ch;
    }
    int sync() override { return 0; }

private:
    std::mutex mutex_;
    std::string data_;
};

InputQueueBuffer gInput;
OutputQueueBuffer gOutput;
std::thread gEngineThread;
std::mutex gLifecycleMutex;
std::atomic<bool> gStarted{false};
std::string gEnginePath;
std::streambuf* gOldCin = nullptr;
std::streambuf* gOldCout = nullptr;
std::streambuf* gOldCerr = nullptr;

void engineMain() {
    gOldCin = std::cin.rdbuf(&gInput);
    gOldCout = std::cout.rdbuf(&gOutput);
    gOldCerr = std::cerr.rdbuf(&gOutput);
    std::cin.clear();
    std::cout.clear();
    std::cerr.clear();
    char arg0[PATH_MAX];
    strlcpy(arg0, gEnginePath.c_str(), sizeof(arg0));
    char* argv[] = { arg0, nullptr };
    pikafish_engine_main(1, argv);
    std::cin.rdbuf(gOldCin);
    std::cout.rdbuf(gOldCout);
    std::cerr.rdbuf(gOldCerr);
    gStarted.store(false);
}
}

@interface ASXPikafishBridge : NSObject
+ (BOOL)startEngine;
+ (void)sendCommand:(NSString*)command;
+ (NSString*)pollOutput;
+ (NSString*)networkPath;
+ (void)stopEngine;
@end

@implementation ASXPikafishBridge
+ (BOOL)startEngine {
    std::lock_guard<std::mutex> lock(gLifecycleMutex);
    if (gStarted.load()) return YES;
    if (gEngineThread.joinable()) gEngineThread.join();
    NSBundle* bundle = [NSBundle bundleForClass:self];
    NSString* executable = bundle.executablePath;
    if (executable.length == 0) return NO;
    gEnginePath = executable.UTF8String ?: "";
    if (gEnginePath.empty()) return NO;
    gStarted.store(true);
    gEngineThread = std::thread(engineMain);
    return YES;
}

+ (void)sendCommand:(NSString*)command {
    if (!command) return;
    const char* utf8 = command.UTF8String;
    if (!utf8) return;
    gInput.push(std::string(utf8) + "\n");
}

+ (NSString*)pollOutput {
    const std::string output = gOutput.take();
    return [[NSString alloc] initWithBytes:output.data()
                                    length:output.size()
                                  encoding:NSUTF8StringEncoding] ?: @"";
}

+ (NSString*)networkPath {
    NSBundle* bundle = [NSBundle bundleForClass:self];
    return [bundle pathForResource:@"pikafish" ofType:@"nnue"] ?: @"";
}

+ (void)stopEngine {
    std::lock_guard<std::mutex> lock(gLifecycleMutex);
    if (gStarted.load()) gInput.push("quit\n");
    if (gEngineThread.joinable()) gEngineThread.join();
}
@end
