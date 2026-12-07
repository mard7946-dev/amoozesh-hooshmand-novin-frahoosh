import test from "node:test";
import assert from "node:assert/strict";
import { ClassroomRoom } from "../src/worker.mjs";

function storage(initial={}) {
  const values=new Map(Object.entries(initial));
  return {get:async k=>values.get(k),put:async(k,v)=>values.set(k,v)};
}
const state=()=>({storage:storage()});

test("room keeps school room participants and published tracks isolated",async()=>{
  const room=new ClassroomRoom(state(),{});
  const joined=await room.join({session_id:"s1",identity_hash:"h1",role:"teacher",display_name:"Teacher",expires_at:Date.now()+60000});
  assert.equal(joined.ok,true);
  assert.equal(joined.participants.length,1);
  assert.equal((await room.recordTracks("s1","h1",[{track_name:"teacher-audio",mid:"0"}])).ok,true);
  assert.equal((await room.listTracks()).published_tracks[0].track_name,"teacher-audio");
});
test("students cannot publish tracks",async()=>{
  const room=new ClassroomRoom(state(),{});
  await room.join({session_id:"s2",identity_hash:"h2",role:"student",display_name:"Student",expires_at:Date.now()+60000});
  const result=await room.recordTracks("s2","h2",[{track_name:"student-audio",mid:"0"}]);
  assert.deepEqual(result,{ok:false,reason:"publish_forbidden"});
});
test("session ownership is checked before room actions",async()=>{
  const room=new ClassroomRoom(state(),{});
  await room.join({session_id:"s3",identity_hash:"owner",role:"teacher",display_name:"Teacher",expires_at:Date.now()+60000});
  assert.equal(await room.getParticipant("s3","attacker"),null);
  assert.equal((await room.getParticipant("s3","owner")).role,"teacher");
});
test("room enforces its 40 participant limit",async()=>{
  const room=new ClassroomRoom(state(),{});
  for(let i=0;i<40;i++) assert.equal((await room.join({session_id:"p"+i,identity_hash:"h"+i,role:"student",display_name:"S",expires_at:Date.now()+60000})).ok,true);
  assert.deepEqual(await room.join({session_id:"p40",identity_hash:"h40",role:"student",display_name:"S",expires_at:Date.now()+60000}),{ok:false,reason:"room_full"});
});
test("expired participants are removed on room access",async()=>{
  const room=new ClassroomRoom(state(),{});
  await room.join({session_id:"old",identity_hash:"h",role:"student",display_name:"S",expires_at:Date.now()-1});
  assert.equal((await room.listTracks()).participants.length,0);
});

test("replaces a capacity reservation with the SFU session id",async()=>{
  const room=new ClassroomRoom(state(),{});
  await room.join({session_id:"pending-1",identity_hash:"owner",role:"teacher",display_name:"Teacher",expires_at:Date.now()+60000});
  assert.deepEqual(await room.replaceSession("pending-1","sfu-1","owner"),{ok:true});
  assert.equal(await room.getParticipant("pending-1","owner"),null);
  assert.equal((await room.getParticipant("sfu-1","owner")).role,"teacher");
});
