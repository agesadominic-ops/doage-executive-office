"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { describeDevice } from "@/lib/device";
import { removePushSubscription, savePushSubscription } from "@/app/(office)/alerts/actions";

type State = "loading" | "unsupported" | "blocked" | "off" | "on" | "busy" | "not-ready";

function keyBytes(base64url: string) {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Switches phone or desktop notifications on or off for this device. */
export function PushToggle({ publicKey }: { publicKey: string | null }) {
  const [state, setState] = useState<State>("loading");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let next: State;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) next = "unsupported";
      else if (!publicKey) next = "not-ready";
      else if (Notification.permission === "denied") next = "blocked";
      else {
        const reg = await navigator.serviceWorker.getRegistration();
        next = (await reg?.pushManager.getSubscription()) ? "on" : "off";
      }
      if (!cancelled) setState(next);
    })().catch(() => { if (!cancelled) setState("unsupported"); });
    return () => { cancelled = true; };
  }, [publicKey]);

  async function turnOn() {
    if (!publicKey) return;
    setState("busy");
    setMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { setState(permission === "denied" ? "blocked" : "off"); return; }
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      const result = await savePushSubscription(sub.toJSON(), describeDevice(navigator.userAgent));
      if (!result.ok) { await sub.unsubscribe(); setMessage(result.message ?? "Try again."); setState("off"); return; }
      setState("on");
      setMessage("Notifications are on for this device.");
    } catch {
      setMessage("This device did not allow notifications. On iPhone, add the app to your home screen first.");
      setState("off");
    }
  }

  async function turnOff() {
    setState("busy");
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await removePushSubscription(sub.endpoint);
      await sub.unsubscribe();
    }
    setState("off");
    setMessage("Notifications are off for this device.");
  }

  return (
    <div className="space-y-2">
      {state === "on" ? <Button variant="outline" onClick={turnOff}>Turn off on this device</Button> : null}
      {state === "off" || state === "busy" ? <Button onClick={turnOn} disabled={state === "busy"}>Turn on notifications on this device</Button> : null}
      {state === "loading" ? <p className="text-sm text-muted">Checking this device…</p> : null}
      {state === "unsupported" ? <p className="text-sm text-muted">This browser cannot show notifications. On iPhone, open the app in Safari, choose Share, then Add to Home Screen, and open it from there.</p> : null}
      {state === "blocked" ? <p className="text-sm text-danger">Notifications are blocked for this site. Allow them in the browser&apos;s site settings, then come back here.</p> : null}
      {state === "not-ready" ? <p className="text-sm text-muted">Notifications are being set up. Try again in a few minutes.</p> : null}
      {message ? <p className="text-sm text-muted">{message}</p> : null}
    </div>
  );
}
