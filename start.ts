import { optionsFromEnv, runRunner } from "./main";

runRunner(optionsFromEnv()).then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
);
