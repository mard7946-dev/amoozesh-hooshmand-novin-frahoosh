import test from "node:test";
import assert from "node:assert/strict";
import { RealtimeSfuClient, SfuRequestError } from "../src/realtime-sfu.mjs";

const env = { REALTIME_SFU_APP_ID: "app-test", REALTIME_SFU_BEARER_TOKEN: "secret-test" };

test("creates a session using the private app bearer token", async () => {
  let captured;
  const client = new RealtimeSfuClient(env, async (url, init) => {
    captured = { url, init };
    return Response.json({ sessionId: "session-1" });
  });
  assert.equal(await client.createSession(), "session-1");
  assert.equal(captured.url, "https://rtc.live.cloudflare.com/v1/apps/app-test/sessions/new");
  assert.equal(captured.init.headers.Authorization, "Bearer secret-test");
  assert.equal(captured.init.method, "POST");
});

test("rejects missing server-side credentials before making a request", async () => {
  let called = false;
  const client = new RealtimeSfuClient({}, async () => { called = true; });
  await assert.rejects(() => client.createSession(), /REALTIME_SFU_APP_ID/);
  assert.equal(called, false);
});

test("sends local track negotiation to the selected session", async () => {
  let captured;
  const client = new RealtimeSfuClient(env, async (url, init) => {
    captured = { url, init };
    return Response.json({ sessionDescription: { type: "answer", sdp: "v=0" }, tracks: [{ mid: "0" }] });
  });
  const result = await client.addTracks("session/1", { sessionDescription: { type: "offer", sdp: "v=0" }, tracks: [{ location: "local", mid: "0", trackName: "teacher-audio" }] });
  assert.equal(captured.url, "https://rtc.live.cloudflare.com/v1/apps/app-test/sessions/session%2F1/tracks/new");
  assert.equal(captured.init.method, "POST");
  assert.deepEqual(JSON.parse(captured.init.body).tracks[0], { location: "local", mid: "0", trackName: "teacher-audio" });
  assert.equal(result.tracks[0].mid, "0");
});

test("uses PUT to close published tracks", async () => {
  let captured;
  const client = new RealtimeSfuClient(env, async (url, init) => {
    captured = { url, init };
    return Response.json({ tracks: [] });
  });
  await client.closeTracks("session-1", ["0", "1"]);
  assert.equal(captured.init.method, "PUT");
  assert.deepEqual(JSON.parse(captured.init.body), { force: true, tracks: [{ mid: "0" }, { mid: "1" }] });
});

test("classifies rate limits as retryable without exposing provider response text", async () => {
  const client = new RealtimeSfuClient(env, async () => new Response("private provider details", { status: 429 }));
  await assert.rejects(() => client.createSession(), error => {
    assert.ok(error instanceof SfuRequestError);
    assert.equal(error.status, 429);
    assert.equal(error.retryable, true);
    assert.doesNotMatch(error.message, /private provider details/);
    return true;
  });
});
