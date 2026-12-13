// Wallet discovery (EIP-6963): every installed EVM wallet announces itself, so the player picks one instead of
// whichever extension won the race for window.ethereum. Falls back to window.ethereum for older wallets.

export type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
type Info = { uuid: string; name: string; icon: string; rdns: string };
type Detail = { info: Info; provider: Eip1193 };

const found = new Map<string, Detail>();
if (typeof window !== "undefined") {
  window.addEventListener("eip6963:announceProvider", (e: Event) => {
    const d = (e as CustomEvent<Detail>).detail;
    if (d?.info?.uuid && d.provider) found.set(d.info.uuid, d);
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}

async function discover(): Promise<Detail[]> {
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((r) => setTimeout(r, 400));
  return [...found.values()];
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const safeIcon = (s: string) => (/^data:image\/(png|svg\+xml|jpeg|webp|gif)[;,]/.test(s) ? s : "");

function choose(list: Detail[]): Promise<Detail> {
  return new Promise((resolve, reject) => {
    const dlg = document.createElement("dialog");
    dlg.id = "wallets";
    dlg.innerHTML = `<h2>CHOOSE A WALLET</h2>
      <p class="sub">Any EVM wallet works. You'll play on the Sepolia testnet.</p>
      <div class="wlist">${list
        .map(
          (d, i) =>
            `<button class="wopt" data-i="${i}">${
              safeIcon(d.info.icon)
                ? `<img src="${esc(safeIcon(d.info.icon))}" alt="" />`
                : "<span class='wdot'></span>"
            }<span>${esc(d.info.name)}</span></button>`,
        )
        .join("")}</div>
      <button class="ghost" data-cancel>CANCEL</button>`;
    document.body.appendChild(dlg);
    const done = (fn: () => void) => {
      dlg.close();
      dlg.remove();
      fn();
    };
    dlg.addEventListener("click", (e) => {
      const t = (e.target as HTMLElement).closest("button");
      if (!t) return;
      if (t.hasAttribute("data-cancel")) done(() => reject(new Error("No wallet chosen.")));
      else done(() => resolve(list[Number(t.dataset.i)]));
    });
    dlg.addEventListener("cancel", () => done(() => reject(new Error("No wallet chosen."))));
    dlg.showModal();
  });
}

/** Resolve the wallet to use: the only one installed, or the player's pick when there are several. */
export async function pickWallet(): Promise<Eip1193> {
  const list = await discover();
  if (list.length === 1) return list[0].provider;
  if (list.length > 1) return (await choose(list)).provider;
  const legacy = (window as { ethereum?: Eip1193 }).ethereum;
  if (legacy) return legacy;
  throw new Error("No wallet found. Install MetaMask, Rabby, Coinbase Wallet or any EVM wallet to play live.");
}

/** Make sure the wallet is on Sepolia, adding the network first if the wallet doesn't know it. */
export async function ensureSepolia(eth: Eip1193) {
  const chainId = "0xaa36a7";
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  } catch (e: unknown) {
    const err = e as { code?: number; message?: string; data?: { originalError?: { code?: number } } } | null;
    const code = err?.code ?? err?.data?.originalError?.code;
    if (code !== 4902 && !/unrecognized|not added|unknown chain/i.test(String(err?.message))) throw e;
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId,
          chainName: "Sepolia",
          nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
          rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"],
          blockExplorerUrls: ["https://eth-sepolia.blockscout.com"],
        },
      ],
    });
  }
}
