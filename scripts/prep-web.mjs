// Copies Zama's prebuilt relayer SDK bundle into the site and exports the contract ABI for the frontend.
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";

const out = "web/public/relayer";
mkdirSync(out, { recursive: true });
cpSync("node_modules/@zama-fhe/relayer-sdk/bundle", out, { recursive: true });
// static hosts serve .cjs with the wrong MIME type, so serve the UMD build as .js
renameSync(`${out}/relayer-sdk-js.umd.cjs`, `${out}/relayer-sdk-js.umd.js`);
// the bundle fetches its wasm and worker from the site root ("/tfhe_bg.wasm")
for (const f of ["tfhe_bg.wasm", "kms_lib_bg.wasm", "workerHelpers.js"]) cpSync(`${out}/${f}`, `web/public/${f}`);

const art = "artifacts/contracts/NightwireBlackBox.sol/NightwireBlackBox.json";
if (!existsSync(art)) throw new Error("Run `npx hardhat compile` first.");
writeFileSync("web/src/abi.json", JSON.stringify(JSON.parse(readFileSync(art, "utf8")).abi, null, 1));
console.log("web prepared");
