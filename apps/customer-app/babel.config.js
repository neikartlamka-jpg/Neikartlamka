/**
 * Release builds drop console.log/info/debug/trace calls (phase3plan.md section 6, MASVS: nothing about the
 * person in device logs). console.warn and console.error stay: they are rare and feed crash reports.
 */
const stripConsole = ({ types: t }) => ({
  name: "strip-console",
  visitor: {
    CallExpression(path) {
      const callee = path.get("callee");
      if (
        callee.isMemberExpression() &&
        t.isIdentifier(callee.node.object, { name: "console" }) &&
        ["log", "info", "debug", "trace"].includes(callee.node.property.name)
      ) {
        if (path.parentPath.isExpressionStatement()) path.parentPath.remove();
        else path.replaceWith(t.identifier("undefined"));
      }
    },
  },
});

module.exports = function (api) {
  const production = api.env("production");
  api.cache.using(() => production);
  return { presets: ["babel-preset-expo"], plugins: production ? [stripConsole] : [] };
};
