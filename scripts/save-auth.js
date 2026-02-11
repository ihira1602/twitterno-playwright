#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { chromium } from "playwright";

function parseArgs(argv) {
    const options = {
        statePath: "playwright/.auth/x-login.json",
        url: "https://x.com/home",
    };
    for (let i = 0; i < argv.length; i += 1) {
        const token = argv[i];
        const next = argv[i + 1];
        switch (token) {
            case "--state":
                options.statePath = next;
                i += 1;
                break;
            case "--url":
                options.url = next;
                i += 1;
                break;
            case "--help":
                options.help = true;
                break;
            default:
                if (token.startsWith("-")) {
                    throw new Error(`Unknown argument: ${token}`);
                }
                break;
        }
    }
    return options;
}

function help() {
    console.log(`
Usage:
  npm run login -- [options]

Options:
  --state <path>     Storage state output path (default: playwright/.auth/x-login.json)
  --url <url>        URL to open (default: https://x.com/home)
  --help
`);
}

async function waitEnter(text) {
    const rl = readline.createInterface({ input, output });
    try {
        await rl.question(text);
    } finally {
        rl.close();
    }
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        help();
        return;
    }

    const outPath = path.resolve(process.cwd(), options.statePath);
    await fs.mkdir(path.dirname(outPath), { recursive: true });

    const browser = await chromium.launch({ headless: false });
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
        console.log(`[login] open ${options.url}`);
        await page.goto(options.url, { waitUntil: "domcontentloaded" });
        await waitEnter(
            "\nブラウザでXログインが完了したら Enter を押してください > ",
        );
        await context.storageState({ path: outPath });
        console.log(`[login] saved storage state -> ${outPath}`);
    } finally {
        await context.close();
        await browser.close();
    }
}

main().catch((error) => {
    console.error(`[fatal] ${error?.stack || String(error)}`);
    process.exitCode = 1;
});
