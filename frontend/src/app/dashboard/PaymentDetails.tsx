import { useEffect, useState } from "react";
import type { Member } from "./RoomTools";
type Detail = { method: string; holder: string; bank: string; number: string; qr: string };
const blank = (method: string): Detail => ({ method, holder: "", bank: "", number: "", qr: "" });

async function qrImage(file: File) {
  if (file.size > 4 * 1024 * 1024 || !["image/png", "image/jpeg"].includes(file.type)) throw Error();
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 400;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 400, 400);
    const scale = 380 / Math.max(image.width, image.height),
      w = image.width * scale,
      h = image.height * scale;
    ctx.drawImage(image, (400 - w) / 2, (400 - h) / 2, w, h);
    const pixels = ctx.getImageData(0, 0, 400, 400);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const v = pixels.data[i] + pixels.data[i + 1] + pixels.data[i + 2] > 390 ? 255 : 0;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = v;
    }
    ctx.putImageData(pixels, 0, 0);
    const png = canvas.toDataURL();
    if (png.length > 80000) throw Error();
    return png;
  } finally {
    image.close();
  }
}

export default function PaymentDetails({
  room,
  user,
  members,
}: {
  room: string;
  user: string;
  members: Member[];
}) {
  const [open, setOpen] = useState(false);
  const [target, select] = useState(user);
  return (
    <details className="groupActions payDetails" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Payment details · GCash, Maya and bank</summary>
      {open && (
        <>
          <label>
            Recipient
            <select value={target} onChange={(e) => select(e.target.value)}>
              <option value={user}>My payment details</option>
              {members
                .filter((m) => m.id !== user)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
          <Accounts
            key={target}
            endpoint={
              "/api/rooms/" +
              encodeURIComponent(room) +
              "/payment-details" +
              (target === user ? "" : "?member=" + encodeURIComponent(target))
            }
            mine={target === user}
          />
        </>
      )}
    </details>
  );
}
async function request(
  endpoint: string,
  action?: Detail | { method: string; remove: true },
): Promise<Detail[]> {
  const res = await fetch(endpoint, {
    method: action ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + localStorage.getItem("ambagup_token"),
    },
    body: JSON.stringify(action),
    signal: AbortSignal.timeout(10000),
    cache: "no-store",
  });
  if (!res.ok) throw Error();
  return res.json();
}
function Accounts({ endpoint, mine }: { endpoint: string; mine: boolean }) {
  const [saved, setSaved] = useState<Detail[]>();
  const [draft, set] = useState(blank("GCash"));
  const [busy, lock] = useState(false);
  const [notice, say] = useState("");
  const [revision, retry] = useState(0);
  useEffect(() => {
    let active = true;
    request(endpoint)
      .then((list) => {
        if (active) {
          setSaved(list);
          set(list.find((x) => x.method === "GCash") ?? blank("GCash"));
          say("");
        }
      })
      .catch(() => {
        if (active) say("Couldn’t load details.");
      });
    return () => {
      active = false;
    };
  }, [endpoint, revision]);
  async function save(remove = false) {
    if (remove && !confirm("Remove your " + draft.method + " details from this group?")) return;
    lock(true);
    say("");
    try {
      const list = await request(endpoint, remove ? { method: draft.method, remove: true } : draft);
      setSaved(list);
      set(list.find((x) => x.method === draft.method) ?? blank(draft.method));
      say(remove ? "Details removed." : "Payment details saved.");
    } catch {
      say("Couldn’t confirm changes. Check the details and try again.");
    } finally {
      lock(false);
    }
  }
  if (!saved)
    return notice ? (
      <p>
        {notice} <button onClick={() => retry((n) => n + 1)}>Retry</button>
      </p>
    ) : (
      <p>Loading details…</p>
    );
  function changeAccount(field: "holder" | "number" | "bank", value: string) {
    set({ ...draft, [field]: value, qr: "" });
    say(draft.qr ? "QR cleared. Upload a new image for the changed account." : "");
  }
  const bank = draft.method === "Bank";
  return (
    <>
      <small>
        {mine
          ? "Everyone in this group can see saved details. Never share a PIN or password."
          : "Check the recipient in your banking app before sending money. These details are supplied by the member."}
      </small>
      {!mine && !saved.length && <p>No payment details shared yet.</p>}
      {saved.map((d) => (
        <div key={d.method} className="payEntry">
          <p>
            <b>
              {d.bank || d.method} · {d.holder}
            </b>
            <br />
            {d.number}
          </p>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(d.number);
                say("Account number copied.");
              } catch {
                say("Select and copy the number above.");
              }
            }}
          >
            Copy {d.method} number
          </button>
          {d.qr && (
            <a href={d.qr} download={d.method + "-QR.png"}>
              <img width="180" height="180" alt={d.method + " payment QR"} src={d.qr} />
              Save QR
            </a>
          )}
        </div>
      ))}
      {mine && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy}>
            <label>
              Payment method
              <select
                value={draft.method}
                onChange={(e) => {
                  set(saved.find((x) => x.method === e.target.value) ?? blank(e.target.value));
                  say("");
                }}
              >
                {["GCash", "Maya", "Bank"].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <label>
              Account holder
              <input
                required
                maxLength={80}
                value={draft.holder}
                onChange={(e) => changeAccount("holder", e.target.value)}
              />
            </label>
            {bank && (
              <label>
                Bank name
                <input
                  required
                  maxLength={80}
                  value={draft.bank}
                  onChange={(e) => changeAccount("bank", e.target.value)}
                />
              </label>
            )}
            <label>
              {bank ? "Account number" : "Mobile number"}
              <input
                required
                inputMode="numeric"
                pattern={bank ? "[0-9]{5,24}" : "09[0-9]{9}"}
                placeholder={bank ? "5–24 digits" : "09XXXXXXXXX"}
                value={draft.number}
                onBlur={(e) => {
                  if (!e.target.validity.valid)
                    say(bank ? "Enter 5–24 digits." : "Enter 11 digits starting with 09.");
                }}
                onChange={(e) => changeAccount("number", e.target.value)}
              />
            </label>
            <label>
              QR image (optional)
              <input
                key={draft.method}
                type="file"
                accept="image/png,image/jpeg"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  lock(true);
                  try {
                    set({ ...draft, qr: await qrImage(file) });
                    say("Check the QR preview before saving.");
                  } catch {
                    say("Choose a clear, cropped PNG or JPEG under 4 MB.");
                  } finally {
                    lock(false);
                  }
                }}
              />
            </label>
            {draft.qr && (
              <>
                <img width="180" height="180" src={draft.qr} alt="QR preview" />
                <button type="button" onClick={() => set({ ...draft, qr: "" })}>
                  Clear QR
                </button>
              </>
            )}
            <button>Save payment details</button>
            {saved.some((d) => d.method === draft.method) && (
              <button type="button" onClick={() => save(true)}>
                Remove {draft.method}
              </button>
            )}
          </fieldset>
        </form>
      )}
      <p role="status">{notice}</p>
    </>
  );
}
