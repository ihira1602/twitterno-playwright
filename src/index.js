#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { chromium } from "playwright";

const DEFAULTS = {
    maxScrolls: 160,
    scrollDelayMs: 1200,
    maxIdleRounds: 20,
    minScrollsBeforeStop: 30,
    headless: false,
    waitForLogin: false,
    browser: "auto",
};

function showHelp() {
    console.log(`
Usage:
  npm run start -- --input <username_or_url> [options]

Required:
  --input <value>                @username or https://x.com/<username>

Options:
  --out-dir <path>               Output directory (default: downloads/<username>)
  --storage-state <path>         Playwright storage state JSON for logged-in session
  --max-scrolls <n>              Max auto-scroll rounds (default: ${DEFAULTS.maxScrolls})
  --scroll-delay <ms>            Delay per scroll in ms (default: ${DEFAULTS.scrollDelayMs})
  --max-idle-rounds <n>          Stop after N no-growth rounds (default: ${DEFAULTS.maxIdleRounds})
  --min-scrolls <n>              Minimum scroll rounds before idle stop (default: ${DEFAULTS.minScrollsBeforeStop})
  --browser <auto|chromium|chrome>  Browser selection (default: ${DEFAULTS.browser})
  --executable-path <path>       Browser executable path (highest priority)
  --cdp-url <url>                Connect to an already running Chrome via CDP
  --headless                     Run browser headless
  --headed                       Run browser with visible window (default)
  --wait-for-login               Pause and wait Enter after manual login
  --help                         Show this help
`);
}

function parseArgs(argv) {
    const args = { ...DEFAULTS };
    for (let i = 0; i < argv.length; i += 1) {
        const token = argv[i];
        const next = argv[i + 1];

        switch (token) {
            case "--input":
                args.input = next;
                i += 1;
                break;
            case "--out-dir":
                args.outDir = next;
                i += 1;
                break;
            case "--storage-state":
                args.storageState = next;
                i += 1;
                break;
            case "--max-scrolls":
                args.maxScrolls = Number.parseInt(next, 10);
                i += 1;
                break;
            case "--scroll-delay":
                args.scrollDelayMs = Number.parseInt(next, 10);
                i += 1;
                break;
            case "--max-idle-rounds":
                args.maxIdleRounds = Number.parseInt(next, 10);
                i += 1;
                break;
            case "--min-scrolls":
                args.minScrollsBeforeStop = Number.parseInt(next, 10);
                i += 1;
                break;
            case "--browser":
                args.browser = String(next || "")
                    .trim()
                    .toLowerCase();
                i += 1;
                break;
            case "--executable-path":
                args.executablePath = next;
                i += 1;
                break;
            case "--cdp-url":
                args.cdpUrl = next;
                i += 1;
                break;
            case "--headless":
                args.headless = true;
                break;
            case "--headed":
                args.headless = false;
                break;
            case "--wait-for-login":
                args.waitForLogin = true;
                break;
            case "--help":
                args.help = true;
                break;
            default:
                if (token.startsWith("-")) {
                    throw new Error(`Unknown argument: ${token}`);
                }
                break;
        }
    }

    if (!Number.isFinite(args.maxScrolls) || args.maxScrolls < 10) {
        throw new Error("--max-scrolls must be >= 10");
    }
    if (!Number.isFinite(args.scrollDelayMs) || args.scrollDelayMs < 200) {
        throw new Error("--scroll-delay must be >= 200");
    }
    if (!Number.isFinite(args.maxIdleRounds) || args.maxIdleRounds < 3) {
        throw new Error("--max-idle-rounds must be >= 3");
    }
    if (
        !Number.isFinite(args.minScrollsBeforeStop) ||
        args.minScrollsBeforeStop < 1
    ) {
        throw new Error("--min-scrolls must be >= 1");
    }
    if (!["auto", "chromium", "chrome"].includes(args.browser)) {
        throw new Error("--browser must be auto, chromium, or chrome");
    }
    if (args.cdpUrl) {
        try {
            const u = new URL(args.cdpUrl);
            if (!["http:", "https:", "ws:", "wss:"].includes(u.protocol)) {
                throw new Error("invalid protocol");
            }
        } catch (_error) {
            throw new Error("--cdp-url must be a valid URL");
        }
    }

    return args;
}

function normalizeUsername(raw) {
    const value = String(raw || "").trim();
    if (!value) return "";
    if (value.startsWith("@")) return value.slice(1);

    if (value.startsWith("http://") || value.startsWith("https://")) {
        try {
            const url = new URL(value);
            const host = url.hostname.toLowerCase();
            if (
                host === "x.com" ||
                host === "www.x.com" ||
                host === "twitter.com" ||
                host === "www.twitter.com"
            ) {
                const first = url.pathname.split("/").filter(Boolean)[0] || "";
                return first.replace(/^@/, "");
            }
        } catch (_error) {
            return "";
        }
    }
    return value;
}

function isValidUsername(username) {
    return /^[A-Za-z0-9_]{1,15}$/.test(username);
}

function mediaPageUrl(username) {
    return `https://x.com/${username}/media`;
}

function normalizeImageUrl(raw) {
    try {
        const url = new URL(raw);
        if (!url.hostname.endsWith("twimg.com")) return "";
        if (!url.pathname.includes("/media/")) return "";
        url.searchParams.set("name", "orig");
        return url.toString();
    } catch (_error) {
        return "";
    }
}

function extensionFromUrl(url) {
    try {
        const parsed = new URL(url);
        const format = parsed.searchParams.get("format");
        if (format && /^[a-zA-Z0-9]{2,8}$/.test(format)) {
            return `.${format.toLowerCase()}`;
        }

        const matched = parsed.pathname.match(/\.([a-zA-Z0-9]{2,8})$/);
        if (matched) {
            return `.${matched[1].toLowerCase()}`;
        }
    } catch (_error) {
        return "";
    }
    return "";
}

function extensionFromContentType(contentType) {
    const value = String(contentType || "").toLowerCase();
    if (value.includes("image/jpeg")) return ".jpg";
    if (value.includes("image/png")) return ".png";
    if (value.includes("image/webp")) return ".webp";
    if (value.includes("image/gif")) return ".gif";
    if (value.includes("image/avif")) return ".avif";
    return "";
}

async function waitForEnter(promptText) {
    const rl = readline.createInterface({ input, output });
    try {
        await rl.question(promptText);
    } finally {
        rl.close();
    }
}

async function ensureDir(dir) {
    await fs.mkdir(dir, { recursive: true });
}

async function pathExists(filePath) {
    try {
        await fs.access(filePath);
        return true;
    } catch (_error) {
        return false;
    }
}

async function detectSystemChromeExecutable() {
    const envCandidates = [process.env.CHROME_PATH, process.env.CHROMIUM_PATH]
        .filter(Boolean)
        .map((s) => String(s));
    const platform = process.platform;
    let candidates = [];

    if (platform === "linux") {
        candidates = [
            "/usr/bin/google-chrome",
            "/usr/bin/google-chrome-stable",
            "/usr/bin/chromium-browser",
            "/usr/bin/chromium",
            "/snap/bin/chromium",
        ];
    } else if (platform === "darwin") {
        candidates = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ];
    } else if (platform === "win32") {
        const pf = process.env["PROGRAMFILES"] || "C:\\Program Files";
        const pfx86 =
            process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
        const local = process.env["LOCALAPPDATA"] || "";
        candidates = [
            `${pf}\\Google\\Chrome\\Application\\chrome.exe`,
            `${pfx86}\\Google\\Chrome\\Application\\chrome.exe`,
            `${local}\\Google\\Chrome\\Application\\chrome.exe`,
            `${pf}\\Chromium\\Application\\chrome.exe`,
        ];
    }

    for (const candidate of [...envCandidates, ...candidates]) {
        if (candidate && (await pathExists(candidate))) {
            return candidate;
        }
    }
    return "";
}

function buildLaunchErrorMessage(tried) {
    const lines = ["Browser launch failed."];
    for (const item of tried) {
        lines.push(`- ${item.label}: ${item.message}`);
    }

    const joined = tried.map((t) => t.message).join("\n");
    if (
        joined.includes("error while loading shared libraries") ||
        joined.includes("libnspr4.so") ||
        joined.includes("libnss3.so")
    ) {
        lines.push("");
        lines.push(
            "Playwright Chromiumの実行に必要な共有ライブラリが不足しています。",
        );
        lines.push("対処案:");
        lines.push("1) sudo npx playwright install-deps chromium");
        lines.push(
            "2) もしくはシステムChromeを使う: --browser chrome または --executable-path <chrome path>",
        );
    }

    return lines.join("\n");
}

async function launchBrowserWithFallback(args) {
    const tried = [];
    const base = { headless: args.headless };

    const attempt = async (label, options) => {
        try {
            const browser = await chromium.launch(options);
            return { browser, launcherLabel: label };
        } catch (error) {
            tried.push({ label, message: String(error) });
            return null;
        }
    };

    if (args.executablePath) {
        const resolved = path.resolve(process.cwd(), args.executablePath);
        const result = await attempt(`executable:${resolved}`, {
            ...base,
            executablePath: resolved,
        });
        if (result) return result;
    }

    if (args.browser === "chrome") {
        const detected = await detectSystemChromeExecutable();
        if (detected) {
            const result = await attempt(`system-chrome:${detected}`, {
                ...base,
                executablePath: detected,
            });
            if (result) return result;
        }

        const channelResult = await attempt("channel:chrome", {
            ...base,
            channel: "chrome",
        });
        if (channelResult) return channelResult;
    }

    if (args.browser === "auto") {
        const detected = await detectSystemChromeExecutable();
        if (detected) {
            const result = await attempt(`system-chrome:${detected}`, {
                ...base,
                executablePath: detected,
            });
            if (result) return result;
        }

        const channelResult = await attempt("channel:chrome", {
            ...base,
            channel: "chrome",
        });
        if (channelResult) return channelResult;
    }

    const chromiumResult = await attempt("playwright-chromium", base);
    if (chromiumResult) return chromiumResult;

    throw new Error(buildLaunchErrorMessage(tried));
}

async function createAutomationSession(args) {
    if (args.cdpUrl) {
        const browser = await chromium.connectOverCDP(args.cdpUrl);
        let context = browser.contexts()[0];
        if (!context) {
            context = await browser.newContext();
        }
        const page = await context.newPage();
        return {
            browser,
            context,
            page,
            launcherLabel: `cdp:${args.cdpUrl}`,
            externalConnection: true,
        };
    }

    const { browser, launcherLabel } = await launchBrowserWithFallback(args);
    const contextOptions = {};
    if (args.storageState) {
        contextOptions.storageState = path.resolve(
            process.cwd(),
            args.storageState,
        );
    }
    const context = await browser.newContext(contextOptions);
    const page = await context.newPage();
    return {
        browser,
        context,
        page,
        launcherLabel,
        externalConnection: false,
    };
}

async function collectImages(page, options) {
    const found = new Set();
    let idleRounds = 0;

    for (let i = 1; i <= options.maxScrolls; i += 1) {
        const step = await page.evaluate(() => {
            const urls = [];
            const seen = new Set();
            const nodes = document.querySelectorAll(
                'a[href*="/photo/"] img, article img[src*="twimg.com/media/"]',
            );

            for (const img of nodes) {
                const raw = img.currentSrc || img.src || "";
                if (!raw) continue;
                if (seen.has(raw)) continue;
                seen.add(raw);
                urls.push(raw);
            }

            const scroller =
                document.scrollingElement || document.documentElement;
            const before = scroller.scrollTop;
            window.scrollBy(0, Math.round(window.innerHeight * 0.92));
            const after = scroller.scrollTop;
            return {
                rawUrls: urls,
                domImageCount: nodes.length,
                before,
                after,
                scrollHeight: scroller.scrollHeight,
                locationHref: location.href,
            };
        });

        const beforeCount = found.size;
        for (const raw of step.rawUrls) {
            const normalized = normalizeImageUrl(raw);
            if (normalized) found.add(normalized);
        }
        const growth = found.size > beforeCount;
        idleRounds = growth ? 0 : idleRounds + 1;

        console.log(
            `[scroll ${i}/${options.maxScrolls}] found=${found.size} growth=${growth} idle=${idleRounds}/${options.maxIdleRounds} domImages=${step.domImageCount} href=${step.locationHref}`,
        );

        const canStop = i >= options.minScrollsBeforeStop;
        if (canStop && idleRounds >= options.maxIdleRounds) {
            console.log(
                `[scroll] stop: no new images for ${idleRounds} rounds (at scroll=${i})`,
            );
            break;
        }

        await page.waitForTimeout(options.scrollDelayMs);
    }

    return Array.from(found);
}

async function downloadImages(context, urls, outDir, username) {
    let success = 0;
    let failed = 0;
    const errors = [];

    for (let i = 0; i < urls.length; i += 1) {
        const url = urls[i];
        const index = i + 1;
        try {
            const response = await context.request.get(url, { timeout: 30000 });
            if (!response.ok()) {
                throw new Error(
                    `HTTP ${response.status()} ${response.statusText()}`,
                );
            }

            const contentType = response.headers()["content-type"] || "";
            const ext =
                extensionFromUrl(url) ||
                extensionFromContentType(contentType) ||
                ".jpg";
            const filename = `${String(index).padStart(4, "0")}-${username}${ext}`;
            const filePath = path.join(outDir, filename);
            const body = await response.body();
            await fs.writeFile(filePath, body);

            success += 1;
            if (index <= 10 || index % 25 === 0 || index === urls.length) {
                console.log(
                    `[download ${index}/${urls.length}] ok -> ${filename}`,
                );
            }
        } catch (error) {
            failed += 1;
            const message = `[download ${index}/${urls.length}] failed: ${url} :: ${String(error)}`;
            errors.push(message);
            console.error(message);
        }
    }

    return { success, failed, errors };
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        showHelp();
        return;
    }

    const username = normalizeUsername(args.input);
    if (!isValidUsername(username)) {
        throw new Error("Invalid --input. Use @username or x.com/<username>");
    }

    const outDir = path.resolve(
        process.cwd(),
        args.outDir || path.join("downloads", username),
    );
    await ensureDir(outDir);

    const { browser, context, page, launcherLabel, externalConnection } =
        await createAutomationSession(args);

    try {
        const url = mediaPageUrl(username);
        console.log(`[start] target=${url}`);
        console.log(`[start] outDir=${outDir}`);
        console.log(`[start] launcher=${launcherLabel}`);
        if (args.cdpUrl && args.storageState) {
            console.log(
                "[start] note: --cdp-url mode ignores --storage-state (uses live Chrome session).",
            );
        }
        console.log(
            `[start] options=headless:${args.headless}, browser:${args.browser}, cdp:${Boolean(args.cdpUrl)}, maxScrolls:${args.maxScrolls}, scrollDelayMs:${args.scrollDelayMs}, maxIdleRounds:${args.maxIdleRounds}, minScrolls:${args.minScrollsBeforeStop}`,
        );

        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
        await page.waitForTimeout(2000);

        if (args.waitForLogin) {
            await waitForEnter(
                "\nChrome上でXにログインできたら Enter を押してください > ",
            );
        }

        const images = await collectImages(page, args);
        console.log(`[collect] total images=${images.length}`);

        if (images.length === 0) {
            console.log("[done] No images found.");
            return;
        }

        const result = await downloadImages(context, images, outDir, username);
        console.log(
            `[done] success=${result.success}, failed=${result.failed}, outDir=${outDir}`,
        );

        if (result.failed > 0) {
            const errorLogPath = path.join(outDir, "_errors.log");
            await fs.writeFile(errorLogPath, result.errors.join("\n"), "utf8");
            console.log(`[done] error log -> ${errorLogPath}`);
        }
    } finally {
        if (!externalConnection) {
            await context.close();
            await browser.close();
        } else {
            await page.close().catch(() => {});
            console.log(
                "[done] CDP mode: Chrome is left running. Close it manually if needed.",
            );
        }
    }
}

main().catch((error) => {
    console.error(`[fatal] ${error?.stack || String(error)}`);
    process.exitCode = 1;
});
