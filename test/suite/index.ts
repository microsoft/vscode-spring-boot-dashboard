// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import { glob } from "glob";
import Mocha from "mocha";
import * as path from "path";

/**
 * Entry point for VS Code. VS Code passes the path of this module as the first
 * argument, so it must not be mistaken for a test pattern.
 *
 * The launch configuration tests need a multi-root workspace and run separately.
 */
export function run(): Promise<void> {
    return runTests("**/*.test.js", ["launchConfigurations.test.js"]);
}

export async function runTests(testPattern: string, ignore: string[] = []): Promise<void> {
    // Create the mocha test
    const mocha = new Mocha({
        ui: "tdd",
        color: true,
        timeout: 10 * 60 * 1000,
    });

    const testsRoot = __dirname;
    const files = await glob(testPattern, { cwd: testsRoot, ignore });
    files.forEach((file) => mocha.addFile(path.resolve(testsRoot, file)));

    return new Promise((c, e) => {
        try {
            mocha.run((failures) => {
                if (failures > 0) {
                    e(new Error(`${failures} tests failed.`));
                } else {
                    c();
                }
            });
        } catch (err) {
            e(err);
        }
    });
}
