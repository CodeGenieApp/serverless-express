import configureFunction from "./configure"
import { getCurrentInvoke as getCurrentInvokeFunction } from "./current-invoke"

// `export =` mirrors `module.exports = configure`, so that the default import is callable from ES modules
declare const serverlessExpress: typeof configureFunction & {
  default: typeof configureFunction;
  configure: typeof configureFunction;
  getCurrentInvoke: typeof getCurrentInvokeFunction;
}

export = serverlessExpress
