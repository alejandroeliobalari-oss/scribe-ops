import { describe, expect, it } from "vitest";
import { b64urlDecode, b64urlEncode, encryptPayload, sendPush, vapidAuthorization } from "./webpush";

// RFC 8291 Appendix A.
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

describe("web push", () => {
  it("encrypts exactly like RFC 8291's example", async () => {
    const out = await encryptPayload({ p256dh: RFC.uaPublic, auth: RFC.auth }, new TextEncoder().encode(RFC.plaintext), {
      salt: b64urlDecode(RFC.salt),
      serverKeys: { publicKey: RFC.asPublic, privateKey: RFC.asPrivate },
    });
    expect(b64urlEncode(out)).toBe(RFC.body);
  });

  it("signs a VAPID token for the push service's origin", async () => {
    const h = await vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", { publicKey: RFC.asPublic, privateKey: RFC.asPrivate, subject: "mailto:x@y.z" }, 0);
    const jwt = h.match(/^vapid t=([^,]+), k=(.+)$/)!;
    expect(jwt[2]).toBe(RFC.asPublic);
    const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(jwt[1]!.split(".")[1]!)));
    expect(claims).toEqual({ aud: "https://fcm.googleapis.com", exp: 12 * 3600, sub: "mailto:x@y.z" });
  });

  it("reports an expired subscription as gone", async () => {
    const fake = (async () => new Response("gone", { status: 410 })) as unknown as typeof fetch;
    const res = await sendPush({ endpoint: "https://push.example/x", p256dh: RFC.uaPublic, auth: RFC.auth }, { title: "t" }, { publicKey: RFC.asPublic, privateKey: RFC.asPrivate, subject: "mailto:a@b.c" }, {}, fake);
    expect(res).toEqual({ ok: false, gone: true, status: 410, error: "gone" });
  });
});
