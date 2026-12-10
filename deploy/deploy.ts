import { writeFileSync } from "fs";
import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const d = await hre.deployments.deploy("NightwireBlackBox", { from: deployer, log: true });
  console.log(`NightwireBlackBox: ${d.address}`);
  if (hre.network.name === "sepolia") {
    writeFileSync(
      "web/public/deployment.json",
      JSON.stringify(
        { address: d.address, chainId: 11155111, tx: d.transactionHash, block: d.receipt?.blockNumber },
        null,
        2,
      ),
    );
  }
};
export default func;
func.id = "deploy_nightwire_blackbox";
func.tags = ["NightwireBlackBox"];
