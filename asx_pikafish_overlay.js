/* ASX Pikafish overlay integration for Ziga Cocos2d JSB.
 * This file is appended to src/game.js by patch_ipa.py.
 * The native engine must expose:
 *   ASX_PIKAFISH.analyze(fen, depth, multiPV, callback)
 * callback receives { type: 'info'|'bestmove'|'error', text: string }.
 */
(function (global) {
    "use strict";

    if (global.__ASX_PIKAFISH_OVERLAY_INSTALLED__) return;
    global.__ASX_PIKAFISH_OVERLAY_INSTALLED__ = true;

    var PIECE = ["k", "a", "b", "r", "c", "n", "p"];
    var FILES = "abcdefghi";

    function buildFen(layer) {
        if (!layer || !layer.chessPieces || layer.chessPieces.length !== 32)
            throw new Error("chessPieces unavailable");

        // FEN is emitted with red at the bottom. App color 0 is red; app row 0
        // is that side's home rank, so FEN row = 9 - app row.
        var board = [];
        for (var r = 0; r < 10; r++) {
            board[r] = [];
            for (var c = 0; c < 9; c++) board[r][c] = "";
        }

        for (var i = 0; i < 32; i++) {
            var p = layer.chessPieces[i];
            if (!p || p.isDead) continue;
            var type = Number(p.chessType);
            var color = Number(p.chessColor);
            var col = Number(p.colIndex);
            var row = Number(p.rowIndex);
            if (type < 0 || type > 6 || (color !== 0 && color !== 1) ||
                col < 0 || col > 8 || row < 0 || row > 9 ||
                Math.floor(col) !== col || Math.floor(row) !== row)
                throw new Error("invalid piece state at index " + i);

            var fenRow = 9 - row;
            if (board[fenRow][col] !== "") throw new Error("overlapping pieces");
            var ch = PIECE[type];
            board[fenRow][col] = color === 0 ? ch.toUpperCase() : ch;
        }

        var rows = [];
        for (var y = 0; y < 10; y++) {
            var empty = 0, line = "";
            for (var x = 0; x < 9; x++) {
                if (board[y][x] === "") empty++;
                else {
                    if (empty) line += String(empty);
                    empty = 0;
                    line += board[y][x];
                }
            }
            if (empty) line += String(empty);
            rows.push(line);
        }

        var side = Number(layer.currentColorPlaying) === 0 ? "w" :
                   Number(layer.currentColorPlaying) === 1 ? "b" : null;
        if (!side) throw new Error("side to move unavailable");
        return rows.join("/") + " " + side + " - - 0 1";
    }

    function addOverlay(layer) {
        if (!layer || layer.__asxPikafishPanel || !global.cc || !cc.LayerColor) return;
        var size = cc.director.getWinSize();
        var panelW = Math.min(270, size.width - 24);
        var panelH = 166;
        var panel = new cc.LayerColor(cc.color(13, 18, 29, 232), panelW, panelH);
        panel.setAnchorPoint(1, 1);
        panel.setPosition(size.width - 12, size.height - 12);
        panel.setLocalZOrder(99999);
        layer.addChild(panel, 99999);
        layer.__asxPikafishPanel = panel;

        function label(text, x, y, fontSize, color) {
            var node = new cc.LabelTTF(text, "Arial", fontSize);
            node.setAnchorPoint(0, 0.5);
            node.setPosition(x, y);
            node.setColor(color || cc.color(235, 240, 248));
            panel.addChild(node);
            return node;
        }

        label("ASX  /  PIKAFISH", 12, panelH - 20, 15, cc.color(110, 205, 255));
        var state = label("engine bridge: checking", 12, panelH - 45, 11, cc.color(190, 198, 210));
        var best = label("bestmove: --", 12, panelH - 69, 12);
        var line1 = label("1. --", 12, panelH - 91, 11);
        var line2 = label("2. --", 12, panelH - 109, 11);
        var line3 = label("3. --", 12, panelH - 127, 11);
        var depth = 18, multiPV = 3;

        function menuItem(text, callback) {
            return cc.MenuItemFont.create(text, callback);
        }
        var analyze = menuItem("ANALYZE", function () {
            var fen;
            try { fen = buildFen(layer); }
            catch (e) { state.setString("board: " + e.message); return; }
            state.setString("depth " + depth + " / MultiPV " + multiPV + " / starting");
            best.setString("bestmove: --");
            line1.setString("1. --"); line2.setString("2. --"); line3.setString("3. --");
            if (!global.ASX_PIKAFISH || typeof global.ASX_PIKAFISH.analyze !== "function") {
                state.setString("native Pikafish bridge not linked");
                return;
            }
            try {
                global.ASX_PIKAFISH.analyze(fen, depth, multiPV, function (event) {
                    if (!event) return;
                    if (event.type === "error") state.setString("engine: " + event.text);
                    else if (event.type === "bestmove") best.setString("bestmove: " + event.text);
                    else if (event.type === "info") {
                        var slot = Math.max(1, Math.min(3, Number(event.multipv || 1)));
                        [line1, line2, line3][slot - 1].setString(slot + ". " + event.text);
                    }
                });
            } catch (e2) { state.setString("bridge error: " + e2.message); }
        });
        var depthItem = menuItem("DEPTH +", function () {
            depth = depth >= 24 ? 12 : depth + 2;
            state.setString("depth " + depth + " / MultiPV " + multiPV);
        });
        var pvItem = menuItem("PV +", function () {
            multiPV = multiPV >= 5 ? 1 : multiPV + 1;
            state.setString("depth " + depth + " / MultiPV " + multiPV);
        });
        var hideItem = menuItem("HIDE", function () { panel.setVisible(false); });
        var menu = new cc.Menu(analyze, depthItem, pvItem, hideItem);
        menu.alignItemsHorizontallyWithPadding(9);
        menu.setPosition(panelW / 2, 17);
        panel.addChild(menu);

        // A small reopen control remains visible after the panel is hidden.
        var reopen = menuItem("PIKA", function () { panel.setVisible(true); });
        var reopenMenu = new cc.Menu(reopen);
        reopenMenu.setPosition(size.width - 43, size.height - 28);
        reopenMenu.setLocalZOrder(100000);
        layer.addChild(reopenMenu, 100000);

        state.setString(global.ASX_PIKAFISH ? "engine bridge detected" : "native Pikafish bridge not linked");
    }

    global.ASX_PIKAFISH_BUILD_FEN = buildFen;
    var proto = global.BkCoTuongGameLayer && global.BkCoTuongGameLayer.prototype;
    if (!proto) return;
    var originalCtor = proto.ctor;
    proto.ctor = function () {
        var result = originalCtor ? originalCtor.apply(this, arguments) : undefined;
        try { addOverlay(this); } catch (e) { cc.warn("ASX overlay: " + e.message); }
        return result;
    };
})(this);
