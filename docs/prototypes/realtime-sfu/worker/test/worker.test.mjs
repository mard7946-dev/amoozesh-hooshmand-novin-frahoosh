import test from "node:test";
import assert from "node:assert/strict";
import { ClassroomRoom } from "../src/worker.mjs";

function storage(initial={}) {
  const values=new Map(Object.entries(initial));
  return {get:async k=>values.get(k),put:async(k,v)=>values.set(k,v)};
}
const state=()=>({storage:storage()});
const participant=(id,role="teacher")=>({
  participant_id:id,identity_hash:"h-"+id,role,display_name:role==="student"?"دانش‌آموز":"Teacher",
  producer_session_id:id+"-pub",consumer_session_id:id+"-sub",expires_at:Date.now()+60000
});

test("room keeps school room participants and published tracks isolated",async()=>{
  const room=new ClassroomRoom(state(),{});
  await room.join({participant_id:"p1",identity_hash:"h-p1",role:"teacher",display_name:"Teacher",expires_at:Date.now()+60000});
  assert.equal((await room.replaceSessions("p1","p1-pub","p1-sub","h-p1")).ok,true);
  assert.equal((await room.recordTracks("p1-pub","h-p1",[{track_name:"teacher-audio",mid:"0"}])).ok,true);
  assert.equal((await room.listTracks()).published_tracks[0].track_name,"teacher-audio");
  assert.equal((await room.listTracks()).published_tracks[0].producer_session_id,"p1-pub");
});
test("students cannot publish tracks",async()=>{
  const room=new ClassroomRoom(state(),{});
  await room.join(participant("p2","student"));
  const result=await room.recordTracks("p2-pub","h-p2",[{track_name:"student-audio",mid:"0"}]);
  assert.deepEqual(result,{ok:false,reason:"publish_forbidden"});
});
test("producer and consumer session ownership is checked",async()=>{
  const room=new ClassroomRoom(state(),{});
  await room.join(participant("p3"));
  assert.equal(await room.getParticipant("p3-pub","attacker"),null);
  assert.equal((await room.getParticipant("p3-pub","h-p3")).participant_id,"p3");
  assert.equal((await room.getParticipant("p3-sub","h-p3")).participant_id,"p3");
});
test("room enforces its 40 participant limit",async()=>{
  const room=new ClassroomRoom(state(),{});
  for(let i=0;i<40;i++) assert.equal((await room.join(participant("p"+i,"student"))).ok,true);
  assert.deepEqual(await room.join(participant("p40","student")),{ok:false,reason:"room_full"});
});
test("expired participants are removed on room access",async()=>{
  const room=new ClassroomRoom(state(),{});
  await room.join({...participant("old","student"),expires_at:Date.now()-1});
  assert.equal((await room.listTracks()).participants.length,0);
});
