// The call's Devices panel (spec 075 AC-001, AC-002, AC-006, AC-007): the microphone, camera and, where the browser can route
// audio to a chosen output, speaker, switched mid-call without leaving. A disclosure inside the call window, not a modal (like
// the tile menu, spec 039): the button says whether it is open, Escape closes it and gives focus back to the button. It opens
// in the control bar's flow, above the buttons, so the window's edges never clip it. A broadcast's view-only viewer publishes
// nothing and gets the speaker only; their devices are listed only when the panel opens (spec 043: none is asked for on join).
// What happens to a device (AC-004, AC-005: unplugged, blocked by the browser, busy) is a status line above the controls, in a
// live region, whether the panel is open or not.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useStrings } from "~/features/shell/use-strings";
import type { CallController } from "./call-controller";
import { DevicesIcon } from "./icons";
import type { Device, DeviceKind } from "./media";
import styles from "./av.module.css";

const KINDS: DeviceKind[] = ["audioinput", "videoinput", "audiooutput"];

export function DeviceMenu({ controller, viewer }: { controller: CallController; viewer: boolean }) {
  const t = useStrings();
  const list = useSyncExternalStore(
    (cb) => controller.subscribe(cb),
    () => controller.deviceList(),
    () => null,
  );
  // The selection follows the devices in use.
  useSyncExternalStore(
    (cb) => controller.subscribe(cb),
    () => KINDS.map((k) => controller.activeDevice(k) ?? "").join("|"),
    () => "",
  );
  // AC-004, AC-005: what last happened to a device, until a switch of that kind works or the call ends.
  const notice = useSyncExternalStore(
    (cb) => controller.subscribe(cb),
    () => controller.deviceNotice(),
    () => null,
  );
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const speakers = controller.canChooseSpeaker() ? (list?.audioOutputs ?? []) : [];
  const shown = open && list !== null;

  // Opened by keyboard or pointer, focus goes to the first chooser.
  useEffect(() => {
    if (shown) panel.current?.querySelector("select")?.focus();
  }, [shown]);

  // A viewer has nothing to choose where the browser cannot route audio, or lists no speaker: no button, only the notices
  // (their last speaker unplugged is still said).
  const nothingToChoose = viewer && (!controller.canChooseSpeaker() || (list !== null && speakers.length === 0));

  const chooser = (kind: DeviceKind, label: string, unnamed: string, devices: Device[]) => {
    const active = controller.activeDevice(kind);
    // The browser's default is listed first (Chromium's "default"); a device not listed shows the first.
    const value = active !== null && devices.some((d) => d.deviceId === active) ? active : (devices[0]?.deviceId ?? "");
    return (
      <label className={styles.deviceChooser}>
        <span>{label}</span>
        <select data-device-kind={kind} value={value} onChange={(e) => void controller.switchDevice(kind, e.target.value)}>
          {devices.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `${unnamed} ${i + 1}`}
            </option>
          ))}
        </select>
      </label>
    );
  };

  return (
    <div
      className={styles.deviceMenu}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation(); // the window folds to its pill on Escape; here Escape only closes the panel
        setOpen(false);
        button.current?.focus();
      }}
    >
      {!nothingToChoose && (
        <button
          ref={button}
          type="button"
          data-action="devices"
          aria-expanded={shown}
          aria-controls={panelId}
          className={styles.round}
          title={t.devices}
          onClick={() => {
            if (!open) void controller.refreshDevices();
            setOpen(!open);
          }}
        >
          <DevicesIcon />
          <span className={styles.label}>{t.devices}</span>
        </button>
      )}
      {/* A live region that is always there, so a screen reader hears each notice as it appears; empty, it takes no room. */}
      <p role="status" data-device-notice={notice ? `${notice.kind}:${notice.reason}` : ""} className={styles.deviceNotice}>
        {notice ? t.deviceNotices[notice.reason][notice.kind] : ""}
      </p>
      {shown && !nothingToChoose && (
        <div ref={panel} id={panelId} role="group" aria-label={t.devices} data-device-panel="" className={styles.devicePanel}>
          {!viewer && chooser("audioinput", t.microphoneDevice, t.microphone, list.audioInputs)}
          {!viewer && chooser("videoinput", t.cameraDevice, t.camera, list.videoInputs)}
          {speakers.length > 0 && chooser("audiooutput", t.speakerDevice, t.speaker, speakers)}
        </div>
      )}
    </div>
  );
}
