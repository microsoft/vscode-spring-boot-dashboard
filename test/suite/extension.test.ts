// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.
import * as assert from "assert";
import * as path from "path";
import * as vscode from "vscode";
import { AppState } from "../../src/BootApp";
import { dashboard } from "../../src/global";
import { documentKey } from "../../src/gutter";
import { StaticBean, StaticEndpoint } from "../../src/models/StaticSymbolTypes";
import { isOlderVersion } from "../../src/models/stsApi";
import { excludeTestMainClasses, isAlive } from "../../src/utils";
import { Bean } from "../../src/views/beans";
import { Endpoint } from "../../src/views/mappings";
import { setupTestEnv, sleep } from "../utils";

suite("Extension Test Suite", () => {

    suiteSetup(async function() {
        await setupTestEnv();
    });

    test("Compares Spring Tools versions with the minimum version", () => {
        assert.ok(isOlderVersion("2.4.1", "2.5.0"));
        assert.ok(isOlderVersion("1.60.0", "2.5.0"));
        assert.ok(!isOlderVersion("2.5.0", "2.5.0"));
        assert.ok(!isOlderVersion("2.5.2026120300", "2.5.0"));
        assert.ok(!isOlderVersion("3.0.0", "2.5.0"));
    });

    test("Normalizes gutter document keys across UNC servers, schemes, and Windows casing", () => {
        assert.notStrictEqual(
            documentKey(vscode.Uri.parse("file://server-a/share/app/Bean.java")),
            documentKey(vscode.Uri.parse("file://server-b/share/app/Bean.java"))
        );
        assert.notStrictEqual(
            documentKey(vscode.Uri.parse("file:///repo/Bean.java")),
            documentKey(vscode.Uri.parse("git:/repo/Bean.java"))
        );
        assert.strictEqual(
            documentKey(vscode.Uri.parse("FILE://SERVER-A/share/app/Bean.java")),
            documentKey(vscode.Uri.parse("file://server-a/share/app/Bean.java"))
        );
        if (process.platform === "win32") {
            assert.strictEqual(
                documentKey(vscode.Uri.parse("file:///C:/Repo/Bean.java")),
                documentKey(vscode.Uri.parse("file:///c%3A/repo/bean.java"))
            );
            assert.strictEqual(
                documentKey(vscode.Uri.file("\\\\server-a\\share\\app\\Bean.java")),
                documentKey(vscode.Uri.parse("file://SERVER-A/Share/App/bean.java"))
            );
        } else {
            assert.notStrictEqual(
                documentKey(vscode.Uri.parse("file:///repo/Bean.java")),
                documentKey(vscode.Uri.parse("file:///repo/bean.java"))
            );
        }
    });

    test("Can detect the current process", () => {
        assert.strictEqual(isAlive(process.pid), true);
    });

    test("Treats a missing process as inactive", () => {
        const error = Object.assign(new Error("Process not found"), { code: "ESRCH" });
        assert.strictEqual(isAlive(1, () => { throw error; }), false);
    });

    test("Treats an inaccessible process as alive", () => {
        const error = Object.assign(new Error("Operation not permitted"), { code: "EPERM" });
        assert.strictEqual(isAlive(1, () => { throw error; }), true);
    });

    test("Keeps process state when detection fails", () => {
        const error = new Error("Process detection unavailable");
        assert.strictEqual(isAlive(1, () => { throw error; }), undefined);
    });

    test("Treats two-dot-prefixed directories as source-folder children", async () => {
        const testSourceFolder = path.resolve("workspace", "src", "test");
        const mainClasses = [
            {
                mainClass: "example.TestApplication",
                projectName: "example",
                filePath: path.join(testSourceFolder, "..generated", "TestApplication.java")
            },
            {
                mainClass: "example.OutsideApplication",
                projectName: "example",
                filePath: path.resolve(testSourceFolder, "..", "outside", "OutsideApplication.java")
            }
        ];
        const classpath = {
            entries: [{
                kind: "source",
                path: testSourceFolder,
                outputFolder: "",
                sourceContainerUrl: "",
                javadocContainerUrl: "",
                isSystem: false,
                isTest: true
            }]
        };

        assert.deepStrictEqual(
            (await excludeTestMainClasses(mainClasses, classpath, async () => false)).map(c => c.mainClass),
            ["example.OutsideApplication"]
        );
    });

    test("Classifies main classes when linked source paths use different filesystem identities", async () => {
        const linkedTestMain = {
            mainClass: "example.LinkedTestApplication",
            projectName: "example",
            filePath: path.resolve("external", "linked-test", "example", "LinkedTestApplication.java")
        };
        const productionMain = {
            mainClass: "example.Application",
            projectName: "example",
            filePath: path.resolve("workspace", "project", "src", "main", "java", "example", "Application.java")
        };
        const classpath = {
            entries: [
                {
                    kind: "source",
                    path: path.resolve("workspace", "project", "linked-test"),
                    outputFolder: "",
                    sourceContainerUrl: "",
                    javadocContainerUrl: "",
                    isSystem: false,
                    isTest: true
                },
                {
                    kind: "source",
                    path: path.resolve("workspace", "project", "src", "main", "java"),
                    outputFolder: "",
                    sourceContainerUrl: "",
                    javadocContainerUrl: "",
                    isSystem: false,
                    isTest: false
                }
            ]
        };
        const classifiedPaths: string[] = [];

        const launchable = await excludeTestMainClasses(
            [linkedTestMain, productionMain],
            classpath,
            async filePath => {
                classifiedPaths.push(filePath);
                return filePath === linkedTestMain.filePath;
            }
        );

        assert.deepStrictEqual(launchable.map(c => c.mainClass), ["example.Application"]);
        assert.deepStrictEqual(classifiedPaths, [linkedTestMain.filePath]);
    });

    test("Keeps unmatched main classes when test-file classification fails", async () => {
        const mainClasses = [{
            mainClass: "example.Application",
            projectName: "example",
            filePath: path.resolve("external", "src", "example", "Application.java")
        }];
        const classpath = {
            entries: [{
                kind: "source",
                path: path.resolve("workspace", "project", "src", "test"),
                outputFolder: "",
                sourceContainerUrl: "",
                javadocContainerUrl: "",
                isSystem: false,
                isTest: true
            }]
        };

        assert.deepStrictEqual(
            await excludeTestMainClasses(mainClasses, classpath, async () => { throw new Error("Command unavailable"); }),
            mainClasses
        );
    });

    test("Can view static beans and mappings", async () => {
        console.log("focusing on dashboard.apps...");
        await vscode.commands.executeCommand("spring.apps.focus");
        console.log("dashboard.apps focused.");

        let rootBean = await dashboard.beansProvider.getChildren();
        while (!rootBean || rootBean.length === 0) {
            console.log("trying to get root project item in beans view");
            await sleep(5 * 1000 /** ms */);
            rootBean = await dashboard.beansProvider.getChildren();
        }
        assert.strictEqual(rootBean.length, 1, "There should be 1 project node in bean explorer.");
        // The project shows up before its index is built, its beans follow with an index update.
        const beanRoot = rootBean[0];
        await waitUntil(async () => !!(await dashboard.beansProvider.getChildren(beanRoot))?.length, "The project should show static beans once it is indexed.");
        // verify beans list
        const beans = await dashboard.beansProvider.getChildren(beanRoot);
        assert.strictEqual(beans?.length, 12, "There should be 12 static beans in total.");
        // verify bean name
        const bean0 = beans[0] as Bean;
        assert.strictEqual(bean0.id, "cacheConfiguration", "The 1st bean should be cacheConfiguration.");
        // verify clicking bean item
        await vscode.commands.executeCommand("spring.dashboard.bean.navigate", bean0);
        await sleep(5 * 1000 /** ms */);
        let openedEditor = vscode.window.activeTextEditor;
        assert.ok(openedEditor?.document.fileName.endsWith("CacheConfiguration.java"), "CacheConfiguration.java are opened.");
        assert.strictEqual(openedEditor?.selection.anchor.line, 32, "The definition of cacheConfiguration should be at line 32.");
        assert.strictEqual(openedEditor?.selection.anchor.character, 6, "The definition of cacheConfiguration should be at character 6.");

        let rootMap = await dashboard.mappingsProvider.getChildren();
        while (!rootMap || rootMap.length === 0) {
            console.log("trying to get root project item in mappings view");
            await sleep(5 * 1000 /** ms */);
            rootMap = await dashboard.mappingsProvider.getChildren();
        }
        assert.strictEqual(rootMap.length, 1, "There should be 1 project node in mapping explorer.");
        const mapRoot = rootMap[0];
        await waitUntil(async () => !!(await dashboard.mappingsProvider.getChildren(mapRoot))?.length, "The project should show static mappings once it is indexed.");
        // verify maps list
        const maps = await dashboard.mappingsProvider.getChildren(mapRoot);
        assert.strictEqual(maps?.length, 17, "There should be 17 static mappings in total.");
        // verify map name
        const map1 = maps[1] as StaticEndpoint;
        assert.strictEqual(map1.label, "/oups [GET]", "The 1st mapping should be /oups [GET].");
        // verify clicking map item
        await vscode.commands.executeCommand("spring.dashboard.endpoint.navigate", map1);
        await sleep(5 * 1000 /** ms */);
        openedEditor = vscode.window.activeTextEditor;
        assert.ok(openedEditor?.document.fileName.endsWith("CrashController.java"), "CrashController.java are opened.");
        assert.strictEqual(openedEditor?.selection.anchor.line, 30, "The definition of CrashController should be at line 30.");
        assert.strictEqual(openedEditor?.selection.anchor.character, 1, "The definition of CrashController should be at character 1.");
    }).timeout(300 * 1000 /** ms */);

    test("Reloads static beans of a project when its Spring index changes", async () => {
        const [app] = dashboard.appsProvider.manager.getAppList();
        assert.ok(app, "The petclinic app should be known.");
        const file = vscode.Uri.file(path.join(vscode.Uri.parse(app.path).fsPath, "src", "main", "java", "org", "springframework", "samples", "petclinic", "DashboardTestBean.java"));
        const showsBean = async () => {
            const beans = await dashboard.beansProvider.getChildren(app) as StaticBean[] | undefined;
            return !!beans?.some(b => b.id === "dashboardTestBean");
        };

        await vscode.workspace.fs.writeFile(file, Buffer.from(
            "package org.springframework.samples.petclinic;\n\n@org.springframework.stereotype.Component\npublic class DashboardTestBean {\n}\n"
        ));
        try {
            await waitUntil(showsBean, "The added bean should show up without a manual refresh.");
        } finally {
            await vscode.workspace.fs.delete(file);
        }
        await waitUntil(async () => !(await showsBean()), "The removed bean should disappear without a manual refresh.");
    }).timeout(300 * 1000 /** ms */);

    test("Should not offer main classes from test source folders", async () => {
        let apps = dashboard.appsProvider.manager.getAppList();
        while (apps.length === 0) {
            console.log("waiting until the app list is populated");
            await sleep(5 * 1000 /** ms */);
            apps = dashboard.appsProvider.manager.getAppList();
        }
        const app = apps[0];

        // petclinic declares a main method in PetClinicApplication plus three more in
        // src/test/java (MysqlTestApplication, PetClinicIntegrationTests, PostgresIntegrationTests).
        const allMainClasses = await app.getMainClasses();
        const testClassNames = ["MysqlTestApplication", "PetClinicIntegrationTests", "PostgresIntegrationTests"];
        const missingTestClasses = testClassNames.filter(name => !allMainClasses.some(c => c.mainClass.endsWith(`.${name}`)));
        assert.deepStrictEqual(missingTestClasses, [], `Expected all test main classes, but got ${JSON.stringify(allMainClasses)}.`);

        // Only the one in src/main/java is a launch candidate. https://github.com/microsoft/vscode-spring-boot-dashboard/issues/420
        const launchable = await app.getLaunchableMainClasses();
        assert.deepStrictEqual(
            launchable.map(c => c.mainClass),
            ["org.springframework.samples.petclinic.PetClinicApplication"],
            "Only the main class in src/main/java should be launchable."
        );

        // A linked source root can be reported using its logical workspace path,
        // while resolveMainClass reports files using the linked target's physical path.
        const mismatchedClasspath = {
            ...app.classpath,
            entries: app.classpath.entries.map(cpe => cpe.kind === "source" && cpe.isTest
                ? { ...cpe, path: path.resolve("logical-workspace", "linked-test-source") }
                : cpe)
        };
        const launchableWithMismatchedPaths = await excludeTestMainClasses(allMainClasses, mismatchedClasspath);
        assert.deepStrictEqual(
            launchableWithMismatchedPaths.map(c => c.mainClass),
            ["org.springframework.samples.petclinic.PetClinicApplication"],
            "JDT should classify test main classes when source-root and file paths use different identities."
        );
    }).timeout(300 * 1000 /** ms */);

    test("Should keep projects with only test main classes launchable", async () => {
        const app = dashboard.appsProvider.manager.getAppList()[0];
        const allMainClasses = await app.getMainClasses();
        const testClassNames = ["MysqlTestApplication", "PetClinicIntegrationTests", "PostgresIntegrationTests"];
        const testMainClasses = allMainClasses.filter(c => testClassNames.some(name => c.mainClass.endsWith(`.${name}`)));
        assert.strictEqual(testMainClasses.length, testClassNames.length, "All test main classes should be resolved.");

        try {
            app.mainClasses = testMainClasses;
            assert.strictEqual(
                await app.getLaunchableMainClasses(),
                testMainClasses,
                "The original list should be returned when every main class is test-scoped."
            );
        } finally {
            app.mainClasses = allMainClasses;
        }
    }).timeout(300 * 1000 /** ms */);

    test("Can view dynamic beans and mappings", async function() {
        // Skip on CI — launching the app is unreliable in headless environments
        // (wmic ENOENT on Windows Server 2025, debug session failures on Linux/macOS).
        if (process.env.CI) {
            console.log("Skipping dynamic beans/mappings test on CI.");
            this.skip();
        }

        const apps = dashboard.appsProvider.manager.getAppList();
        assert.strictEqual(apps.length, 1, "There are 1 app in the app list.");
        const app = apps[0];

        // No QuickPick is expected: petclinic's other main classes all live in test
        // source folders, so PetClinicApplication is the only launch candidate.
        await vscode.commands.executeCommand("spring-boot-dashboard.localapp.run", app);
        while (app.state !== AppState.RUNNING) {
            await sleep(5 * 1000 /** ms */);
            console.log("waiting until the app is at the running state");
        }
        assert.strictEqual(app.state, AppState.RUNNING, "The state of the app is running.");

        // verify all beans
        dashboard.beansProvider.showAll = true;
        await sleep(20 * 1000 /** ms */);
        let rootBeanAll = await dashboard.beansProvider.getChildren();
        while (!rootBeanAll || rootBeanAll.length === 0) {
            console.log("trying to get root project item in beans view");
            await sleep(5 * 1000 /** ms */);
            rootBeanAll = await dashboard.beansProvider.getChildren();
        }
        assert.strictEqual(rootBeanAll.length, 1, "There should be 1 project node in bean explorer.");
        const allBeans = await dashboard.beansProvider.getChildren(rootBeanAll[0]);
        assert.ok(allBeans && allBeans.length > 300, `There should be more than 300 beans in total, but got ${allBeans?.length}.`);
        // verify active bean name
        const targetBean = allBeans.find(b => (b as Bean).id === "applicationAvailability") as Bean;
        assert.ok(targetBean, "There should be a bean named applicationAvailability.");
        // verify clicking bean item
        await vscode.commands.executeCommand("spring.dashboard.bean.open", targetBean);
        await sleep(5 * 1000 /** ms */);
        let openedEditor = vscode.window.activeTextEditor;
        assert.ok(openedEditor?.document.fileName.includes("ApplicationAvailabilityBean"), "ApplicationAvailabilityBean should be opened.");

        // verify all maps
        dashboard.mappingsProvider.showAll = true;
        await sleep(20 * 1000 /** ms */);
        let rootMap = await dashboard.mappingsProvider.getChildren();
        while (!rootMap || rootMap.length === 0) {
            console.log("trying to get root project item in mappings view");
            await sleep(5 * 1000 /** ms */);
            rootMap = await dashboard.mappingsProvider.getChildren();
        }
        assert.strictEqual(rootMap.length, 1, "There should be 1 project node in mapping explorer.");
        // verify maps list
        const allMaps = await dashboard.mappingsProvider.getChildren(rootMap[0]);
        assert.ok(allMaps && allMaps.length > 30, `There should be more than 30 mappings in total, but got ${allMaps?.length}.`);
        // verify map name
        const targetMap = allMaps.find(m => (m as Endpoint).label === "/actuator [GET]") as Endpoint;
        assert.ok(targetMap, "There should be a mapping for /actuator [GET].");
        assert.strictEqual(targetMap.handler, "Actuator root web endpoint", "The /actuator [GET] mapping's handler should be 'Actuator root web endpoint'.");
        // verify clicking map item
        await vscode.commands.executeCommand("spring.dashboard.endpoint.open", targetMap);
        await sleep(5 * 1000 /** ms */);
        openedEditor = vscode.window.activeTextEditor;
        // open in simple browser
        assert.ok(!openedEditor, "Should open a simple browser.");
    }).timeout(300 * 1000 /** ms */);
});

async function waitUntil(condition: () => Promise<boolean>, message: string, timeoutMs = 120 * 1000) {
    const deadline = Date.now() + timeoutMs;
    while (!(await condition())) {
        assert.ok(Date.now() < deadline, message);
        await sleep(1000);
    }
}
