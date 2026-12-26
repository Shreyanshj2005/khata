type Config = { appId: string; configId: string; version: string };
type MetaSDK = {
  init: (settings: {
    appId: string;
    version: string;
    xfbml: boolean;
    autoLogAppEvents: boolean;
    cookie: boolean;
  }) => void;
  login: (
    callback: (response: { authResponse?: { code?: string } }) => void,
    options: Record<string, unknown>,
  ) => void;
};
type Assets = { phoneNumberId: string; wabaId: string; coexistence: boolean };
let sdkPromise: Promise<MetaSDK> | undefined;
export function loadMeta(config: Config) {
  if (!sdkPromise) {
    sdkPromise = new Promise<MetaSDK>((resolve, reject) => {
      const script = document.createElement("script");
      const host = window as Window & { FB?: MetaSDK; fbAsyncInit?: () => void };
      let settled = false;
      const cleanup = () => {
        settled = true;
        clearTimeout(timeout);
        script.onerror = null;
        if (host.fbAsyncInit === initialize) delete host.fbAsyncInit;
      };
      const fail = () => {
        if (settled) return;
        cleanup();
        script.remove();
        reject(
          Error(
            "Meta sign-in could not load. Check your connection and allow connect.facebook.net for this site, then reload.",
          ),
        );
      };
      const timeout = window.setTimeout(fail, 20000);
      // sdk.js initially exposes a temporary FB stub. Its load event can
      // fire before the actual login code replaces it and calls fbAsyncInit.
      function initialize() {
        if (settled) return;
        try {
          const sdk = host.FB;
          if (!sdk || typeof sdk.login !== "function") return fail();
          sdk.init({
            appId: config.appId,
            version: config.version,
            xfbml: false,
            autoLogAppEvents: false,
            cookie: false,
          });
          cleanup();
          resolve(sdk);
        } catch {
          fail();
        }
      }
      host.fbAsyncInit = initialize;
      script.async = true;
      script.src = "https://connect.facebook.net/en_US/sdk.js";
      script.crossOrigin = "anonymous";
      script.onerror = fail;
      document.head.appendChild(script);
    }).catch((error) => {
      sdkPromise = undefined;
      throw error;
    });
  }
  return sdkPromise;
}
export function launchSignup(sdk: MetaSDK, configId: string, signal: AbortSignal) {
  return new Promise<Assets & { code: string }>((resolve, reject) => {
    let code: string | undefined,
      assets: Assets | undefined,
      closed = false;
    let partial: number | undefined;
    const close = () => {
      clearTimeout(partial);
      closed = true;
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", cancel);
    };
    const fail = (message: string) => {
      close();
      reject(Error(message));
    };
    const cancel = () => fail("Connection cancelled. You can try again.");
    const timer = window.setTimeout(
      () => fail("Meta sign-in timed out. Please try again."),
      600000,
    );
    function finish() {
      if (assets && code && !closed) {
        close();
        resolve({ ...assets, code });
      }
    }
    function receive(event: MessageEvent) {
      if (
        ![
          "https://www.facebook.com",
          "https://web.facebook.com",
          "https://business.facebook.com",
          "https://m.facebook.com",
        ].includes(event.origin)
      )
        return;
      let payload;
      try {
        payload = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (payload?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (payload.event === "CANCEL") return cancel();
      if (payload.event === "ERROR")
        return fail(
          "Meta could not verify the account. Check your business permissions and try again.",
        );
      const coexistence =
        payload.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" ||
        (payload.event === "FINISH" && payload.data?.is_on_biz_app === true);
      if (!coexistence && payload.event !== "FINISH") {
        if (String(payload.event).startsWith("FINISH"))
          fail("Choose an active WhatsApp Business number to finish connecting.");
        return;
      }
      const { phone_number_id: phoneNumberId, waba_id, messaging_account_ids } = payload.data ?? {};
      const wabaId =
        waba_id ??
        (Array.isArray(messaging_account_ids) && messaging_account_ids.length === 1
          ? messaging_account_ids[0]
          : undefined);
      if (
        waba_id &&
        Array.isArray(messaging_account_ids) &&
        !messaging_account_ids.includes(waba_id)
      )
        return fail("Conflicting WhatsApp accounts. Select just one account and reconnect.");
      if (![phoneNumberId, wabaId].every((id) => typeof id === "string" && /^\d{3,32}$/.test(id)))
        return fail(
          "Meta did not return a phone number. Select your business number and try again.",
        );
      assets = { phoneNumberId, wabaId, coexistence };
      finish();
    }
    if (signal.aborted) return cancel();
    window.addEventListener("message", receive);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      sdk.login(
        (response) => {
          if (closed) return;
          code = response?.authResponse?.code;
          if (!code) return cancel();
          clearTimeout(partial);
          partial = window.setTimeout(
            () =>
              fail(
                "Facebook signed in but no number was returned. Open Khata in Chrome, allow pop-ups and finish linking the number in WhatsApp Business.",
              ),
            45000,
          );
          finish();
        },
        {
          config_id: configId,
          response_type: "code",
          override_default_response_type: true,
          extras: {
            setup: {},
            featureType: "whatsapp_business_app_onboarding",
            sessionInfoVersion: "3",
          },
        },
      );
    } catch {
      fail("Allow pop-ups for this site and try again.");
    }
  });
}
