/* Cocos2d-JS adapter for the Objective-C class in PikafishBridge.framework. */
(function (global) {
    "use strict";
    if (global.__ASX_PIKA_NATIVE_ADAPTER__) return;
    global.__ASX_PIKA_NATIVE_ADAPTER__ = true;

    var CLASS = "ASXPikafishBridge";
    var started = false;
    var ready = false;
    var timer = null;
    var pending = null;
    var activeCallback = null;
    var outputBuffer = "";

    function call(method, arg) {
        if (!global.jsb || !jsb.reflection || !jsb.reflection.callStaticMethod)
            throw new Error("Cocos iOS reflection bridge unavailable");
        return arguments.length > 1
            ? jsb.reflection.callStaticMethod(CLASS, method, arg)
            : jsb.reflection.callStaticMethod(CLASS, method);
    }

    function send(line) { call("sendCommand:", line); }

    function dispatch(line) {
        if (line === "uciok") {
            var network = String(call("networkPath"));
            if (!network) {
                if (activeCallback) activeCallback({ type: "error", text: "NNUE resource not found in framework" });
                return;
            }
            send("setoption name EvalFile value " + network);
            send("setoption name Threads value 2");
            send("setoption name Hash value 64");
            send("isready");
            return;
        }
        if (line === "readyok") {
            ready = true;
            if (pending) runPending();
            return;
        }
        if (!activeCallback) return;
        if (/^info\s/.test(line)) {
            var mp = line.match(/\bmultipv\s+(\d+)/);
            var dep = line.match(/\bdepth\s+(\d+)/);
            var score = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
            var pv = line.match(/\bpv\s+(.+)$/);
            activeCallback({
                type: "info",
                multipv: mp ? Number(mp[1]) : 1,
                depth: dep ? Number(dep[1]) : 0,
                text: (dep ? "d" + dep[1] + " " : "") +
                      (score ? score[1] + " " + score[2] + " " : "") +
                      (pv ? pv[1] : line)
            });
        } else if (/^bestmove\s/.test(line)) {
            var bm = line.match(/^bestmove\s+(\S+)/);
            activeCallback({ type: "bestmove", text: bm ? bm[1] : line });
        } else if (/^(info string|Error|error)/.test(line)) {
            activeCallback({ type: "error", text: line });
        }
    }

    function poll() {
        try {
            var text = call("pollOutput");
            if (!text) return;
            outputBuffer += String(text);
            var lines = outputBuffer.split(/\r?\n/);
            outputBuffer = lines.pop() || "";
            for (var i = 0; i < lines.length; i++) if (lines[i]) dispatch(lines[i]);
        } catch (e) {
            if (activeCallback) activeCallback({ type: "error", text: String(e.message || e) });
        }
    }

    function ensureStarted() {
        if (!started) {
            if (!call("startEngine")) throw new Error("Pikafish engine failed to start");
            started = true;
            send("uci");
        }
        if (!timer) timer = global.setInterval(poll, 100);
    }

    function runPending() {
        if (!pending || !ready) return;
        var job = pending;
        pending = null;
        send("stop");
        send("setoption name MultiPV value " + job.multiPV);
        send("position fen " + job.fen);
        send("go depth " + job.depth);
    }

    global.ASX_PIKAFISH = {
        analyze: function (fen, depth, multiPV, callback) {
            try {
                ensureStarted();
                activeCallback = typeof callback === "function" ? callback : null;
                pending = {
                    fen: String(fen),
                    depth: Math.max(1, Math.min(40, Number(depth) || 18)),
                    multiPV: Math.max(1, Math.min(5, Number(multiPV) || 3))
                };
                if (ready) runPending();
            } catch (e) {
                if (callback) callback({ type: "error", text: String(e.message || e) });
            }
        },
        stop: function () {
            if (started) send("stop");
        },
        shutdown: function () {
            if (timer) global.clearInterval(timer);
            timer = null;
            if (started) call("stopEngine");
            started = false;
            ready = false;
        }
    };
})(this);
