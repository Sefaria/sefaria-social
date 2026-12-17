// The call's Devices panel (spec 075): microphone, camera and, where the browser can route audio, speaker, switched mid-call
// without leaving. A disclosure inside the call window, not a modal: the button says whether it is open, Escape closes it and
// gives focus back to the button. A broadcast's view-only viewer publishes nothing and gets the speaker only. What happened to
// a device (unplugged, blocked, busy) shows as a status line above the controls until the viewer picks a device again.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useStrings } from "~/features/shell/use-strings";
import type { CallController } from "./call-controller";
import { DevicesIcon } from "./icons";
import type { Device, DeviceKind } from "./media";
import styles from "./av.module.css";

const useTick = (controller: CallController) =>
  useSyncExternalStore(
    (cb) => controller.subscribe(cb),
    () => controller.deviceList(),
    () => null,
  );

/** The last thing that happened to a device, as a status line (spec 075 AC-004, AC-005). */
export function DeviceNoticeLine({ controller }: { controller: CallController }) {
  const t = useStrings();
  const notice = useSyncExternalStore(
    (cb) => controller.subscribe(cb),
    () => controller.deviceNotice(),
    () => null,
  );
  if (!notice) return null;
  return (
    <p role="status" data-device-notice={`${notice.kind}:${notice.reason}`} className={styles.deviceNotice}>
      {t.deviceNotices[notice.reason][notice.kind]}
    </p>
  );
}

export function DeviceMenu({ controller, viewer }: { controller: CallController; viewer: boolean }) {
  const t = useStrings();
  const list = useTick(controller);
  // Re-render on every controller change too, so the selection follows the device in use.
  useSyncExternalStore(
    (cb) => controller.subscribe(cb),
    () =>
      controller.activeDevice("audioinput") +
      "|" +
      controller.activeDevice("videoinput") +
      "|" +
      controller.activeDevice("audiooutput"),
    () => "",
  );
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const speakers = controller.canChooseSpeaker() ? (list?.audioOutputs ?? []) : [];

  useEffect(() => {
    if (!open || !list) return;
    const first = document.getElementById(panelId)?.querySelector<HTMLSelectElement>("select");
    first?.focus();
  }, [open, panelId, list]);

  // A view-only viewer's call lists no devices when it joins (spec 043): the button shows where a speaker can be chosen,
  // and the list is read when the panel opens.
  if (viewer ? !controller.canChooseSpeaker() || (list && speakers.length === 0) : !list) return null;

  const chooser = (kind: DeviceKind, label: string, name: string, devices: Device[]) => {
    const active = controller.activeDevice(kind);
    // The browser's default device is listed as "default" by Chromium; anything else unknown shows the first in the list.
    const value = active && devices.some((d) => d.deviceId === active) ? active : (devices[0]?.deviceId ?? "");
    return (
      <label className={styles.deviceChooser}>
        <span>{label}</span>
        <select data-device-kind={kind} value={value} onChange={(e) => void controller.switchDevice(kind, e.target.value)}>
          {devices.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `${name} ${i + 1}`}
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
        e.stopPropagation(); // the window would fold to the pill on Escape; here Escape only closes the panel
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        data-action="devices"
        aria-expanded={open}
        aria-controls={panelId}
        className={styles.round}
        title={t.devices}
        onClick={() => {
          if (!open && !list) void controller.refreshDevices();
          setOpen((o) => !o);
        }}
      >
        <DevicesIcon />
        <span className={styles.label}>{t.devices}</span>
      </button>
      {open && list && (
        <div id={panelId} role="group" aria-label={t.devices} data-device-panel="" className={styles.devicePanel}>
          {!viewer && chooser("audioinput", t.microphoneDevice, t.microphone, list.audioInputs)}
          {!viewer && chooser("videoinput", t.cameraDevice, t.camera, list.videoInputs)}
          {speakers.length > 0 && chooser("audiooutput", t.speakerDevice, t.speaker, speakers)}
        </div>
      )}
    </div>
  );
}
