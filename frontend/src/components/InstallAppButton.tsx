import { useEffect, useState } from "react";
import { Download, PlusSquare, Share, X } from "lucide-react";
import { canPromptInstall, isIosDevice, onInstallAvailabilityChange, promptInstall, runningAsInstalledApp } from "../lib/installApp";

/** "Get the app": the browser's install dialog where available, otherwise clear steps. */
export function InstallAppButton({ className = "public-primary-button", label = "Get The App" }: { className?: string; label?: string }) {
  const [, setTick] = useState(0);
  const [helpOpen, setHelpOpen] = useState(false);
  const [installed, setInstalled] = useState(() => runningAsInstalledApp());

  useEffect(() => onInstallAvailabilityChange(() => setTick((value) => value + 1)), []);

  if (installed) return null;

  const install = async () => {
    if (canPromptInstall()) {
      if (await promptInstall()) setInstalled(true);
      return;
    }
    setHelpOpen(true);
  };

  return (
    <>
      <button type="button" className={className} onClick={() => void install()}>
        <Download size={17} aria-hidden="true" /> {label}
      </button>
      {helpOpen ? <InstallHelp onClose={() => setHelpOpen(false)} /> : null}
    </>
  );
}

function InstallHelp({ onClose }: { onClose: () => void }) {
  const ios = isIosDevice();
  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  return (
    <div className="install-backdrop" role="presentation" onClick={onClose}>
      <div className="install-dialog" role="dialog" aria-modal="true" aria-labelledby="install-title" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="install-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        <img src="/emerald-favicon-192.png?v=4" alt="" width={64} height={64} />
        <h2 id="install-title">Install Emerald</h2>
        {ios ? (
          <ol>
            <li><Share size={18} aria-hidden="true" /> <span>Tap <strong>Share</strong> in Safari's toolbar.</span></li>
            <li><PlusSquare size={18} aria-hidden="true" /> <span>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</span></li>
          </ol>
        ) : (
          <ol>
            <li><Download size={18} aria-hidden="true" /> <span>In Chrome or Edge, choose <strong>Install</strong> from the address bar or the browser menu.</span></li>
            <li><Share size={18} aria-hidden="true" /> <span>In Safari on a Mac, choose <strong>File &gt; Add to Dock</strong>.</span></li>
          </ol>
        )}
        <p>Emerald opens full screen from your home screen. After you sign in, turn on Face ID in Account settings to sign in with a glance.</p>
      </div>
    </div>
  );
}
