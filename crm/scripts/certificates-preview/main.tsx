import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "../../src/styles.css";
import "./preview.css";
import { CertificatesTab } from "../../src/pages/account/CertificatesTab";
import SignatureManager from "../../src/components/SignatureManager";
import { account, mode, profile, reset, sampleMark, simulate } from "./fixtures";

function Demo() {
  const settings = location.pathname === "/settings";
  const [issuer, setIssuer] = useState(profile);
  const [scenario, setScenario] = useState(mode);
  useEffect(() => {
    const sync = () => setScenario(mode());
    window.addEventListener("certificate-test-mode", sync);
    return () => window.removeEventListener("certificate-test-mode", sync);
  }, []);
  const [confirmReset, setConfirmReset] = useState(false);
  return <>
    <header className="demo-bar"><img src="/logo.png" alt="HOA Insurance Agency" />
      <strong>Local CRM preview</strong><span>Fictional data only · No connected services</span>
      <span className="demo-issuer">Alex Sales</span>
    </header>
    <main className="demo-main">
      {settings ? <div className="card demo-signature">
        <h2>My signature</h2>
        <p>Use test initials only. This preview saves the image in this browser until you reset it.</p>
        <SignatureManager key={issuer.signatureKey} profile={issuer} onChange={setIssuer} />
        <div className="demo-tools"><button className="secondary" onClick={() => { sampleMark(); location.reload(); }}>Restore sample signature</button>
          <span>After saving, return to the Certificates tab to review your draft.</span></div>
      </div> : <>
        <div className="demo-title">
          <div><span>CLIENT   /   WORCESTER, MA</span><h1>{account.name}</h1></div>
          <div className="demo-tools">
            <label>Test scenario
              <select value={scenario} onChange={e => simulate(e.target.value)}>
                <option value="normal">Normal issuance</option>
                <option value="upload">Interrupt before upload</option>
                <option value="attach">Interrupt after upload</option>
              </select>
            </label>
            <a href="/settings?tab=signature" target="_blank" rel="noreferrer">My signature ↗</a>
            {confirmReset ? <>
              <button className="secondary" onClick={() => { reset(); location.reload(); }}>Clear test records</button>
              <button className="link" onClick={() => setConfirmReset(false)}>Cancel</button>
            </> : <button className="secondary" onClick={() => setConfirmReset(true)}>Reset demo</button>}
          </div>
        </div>
        <CertificatesTab account={account} profile={issuer} />
        <p className="muted small">CRM ACORD 25 template · Fictional records and test signatures stay in this browser until reset. Use test data only.</p>
      </>}
    </main>
  </>;
}
createRoot(document.getElementById("root")!).render(<Demo />);
