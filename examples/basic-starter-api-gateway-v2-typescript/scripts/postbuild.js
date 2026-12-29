// Copies the non-TypeScript files the Lambda function needs into dist.
// Uses Node.js rather than `cp` so that it also works on Windows.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const dist = path.join(root, "dist");

fs.cpSync(path.join(root, "src", "views"), path.join(dist, "views"), {
  recursive: true,
});

for (const file of [
  "package.json",
  "package-lock.json",
  "src/code-genie-logo.png",
]) {
  fs.copyFileSync(path.join(root, file), path.join(dist, path.basename(file)));
}
