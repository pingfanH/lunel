const fs = require('node:fs/promises');
const path = require('node:path');
const { withAppBuildGradle, withDangerousMod, withMainApplication } = require('expo/config-plugins');

module.exports = function withBrowserProxy(config) {
  config = withMainApplication(config, next => {
    const source = next.modResults.contents;
    if (!source.includes('add(BrowserProxyPackage())')) {
      const packages = 'PackageList(this).packages.apply {';
      if (!source.includes(packages)) throw new Error('Unable to register the Lunel WebView proxy');
      next.modResults.contents = source.replace(packages, packages + '\n              add(BrowserProxyPackage())');
    }
    return next;
  });
  config = withAppBuildGradle(config, next => {
    const dependency = 'implementation "androidx.webkit:webkit:1.14.0"';
    if (!next.modResults.contents.includes(dependency)) {
      next.modResults.contents = next.modResults.contents.replace(/^dependencies \{/m, 'dependencies {\n    ' + dependency);
    }
    return next;
  });
  return withDangerousMod(config, ['android', async next => {
    const packageName = next.android.package;
    const directory = path.join(next.modRequest.platformProjectRoot, 'app/src/main/java', ...packageName.split('.'));
    const source = await fs.readFile(path.join(__dirname, 'BrowserProxyPackage.kt'), 'utf8');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'BrowserProxyPackage.kt'), source.replace('package dev.lunel.app', 'package ' + packageName));
    return next;
  }]);
};
