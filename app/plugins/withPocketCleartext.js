const { withAndroidManifest } = require("expo/config-plugins");

module.exports = function withPocketCleartext(config) {
  return withAndroidManifest(config, next => {
    const [application] = next.modResults.manifest.application;
    application.$["android:usesCleartextTraffic"] = "true";
    return next;
  });
};
