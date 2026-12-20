import { useState } from "react";
import Modal from "../../src/components/Modal";
import { client } from "./fixtures";

export default function FrontDraft({ recordId, label, disabled }: {recordId: string; label: string; disabled: boolean}) {
  const [description, setDescription] = useState("");
  async function open() {
    const { data } = await client.models.Certificate.get({ id: recordId });
    if (data?.s3Key) setDescription(`${data.holderName} · Certificate ${data.certificateNumber}.pdf`);
  }
  return <>
    <button className="link" disabled={disabled} onClick={open}>{label}</button>
    {description && <Modal title="Local email preview" onClose={() => setDescription("")}>
      <p><strong>Certificate attachment</strong></p>
      <p>{description}</p>
      <p>This preview is disconnected from Front. No email or draft has been created.</p>
    </Modal>}
  </>;
}
