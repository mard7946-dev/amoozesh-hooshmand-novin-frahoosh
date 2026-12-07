import { RealtimeSfuClient } from "./realtime-sfu.mjs";

const json = (body, status=200, headers={}) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type":"application/json; charset=utf-8", ...headers }
});
const clean = value => String(value ?? "").trim();
const tehranSessionDate = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const value = type => parts.find(part => part.type === type)?.value || "";
  return value("year") + "-" + value("month") + "-" + value("day");
};
const normalizeRole = value => {
  const role=clean(value).toLocaleLowerCase("fa").replace(/[يى]/g,"ی").replace(/ك/g,"ک");
  if (["teacher","دبیر","معلم"].includes(role)) return "teacher";
  if (["student","دانش‌آموز","دانش آموز"].includes(role)) return "student";
  if (["manager","مدیر","مدیریت"].includes(role)) return "manager";
  return role;
};
const digest = async value => {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return [...bytes].map(v=>v.toString(16).padStart(2,"0")).join("");
};
const corsHeaders = (request, env) => {
  const origin=request.headers.get("Origin") ?? "";
  const allowed=new Set([clean(env.APP_ORIGIN), "https://mard7946-dev.github.io"].filter(Boolean));
  const headers={"Vary":"Origin","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, content-type"};
  if(allowed.has(origin)) headers["Access-Control-Allow-Origin"]=origin;
  return headers;
};
const fail = (message,status=400,headers={}) => json({ok:false,message},status,headers);

async function authorize(request, env, body) {
  const bearer=clean(request.headers.get("Authorization")).replace(/^Bearer\s+/i,"");
  if(!bearer) return {response:fail("ابتدا وارد سامانه شوید.",401)};
  const supabaseUrl=clean(env.SUPABASE_URL);
  const anon=clean(env.SUPABASE_ANON_KEY);
  if(!supabaseUrl || !anon) return {response:fail("اتصال امن به سامانه تنظیم نشده است.",503)};
  const upstream=await fetch(supabaseUrl.replace(/\/$/,"")+"/functions/v1/classroom-authorize",{
    method:"POST",
    headers:{"Content-Type":"application/json","apikey":anon,"Authorization":"Bearer "+bearer},
    body:JSON.stringify({room_id:body.room_id,schedule_entry_id:body.schedule_entry_id,active_role:body.active_role})
  });
  const result=await upstream.json().catch(()=>({}));
  if(!upstream.ok || result.ok!==true || !result.room || !result.profile?.tenant_school_id) {
    return {response:fail(result.message || "مجوز ورود به کلاس تأیید نشد.",upstream.status || 403)};
  }
  const role=normalizeRole(result.profile.role);
  if(!["teacher","student"].includes(role)) return {response:fail("این نسخهٔ آزمایشی فقط برای دبیر و دانش‌آموز مجاز است.",403)};
  return {bearer,profile:result.profile,room:result.room,role};
}

export class ClassroomRoom {
  constructor(state, env) { this.state=state; this.env=env; }
  async snapshot() {
    const data=await this.state.storage.get("room-state");
    return data && typeof data==="object" ? data : {participants:{},tracks:{}};
  }
  async join(participant) {
    const state=await this.snapshot();
    const now=Date.now();
    for(const [id,p] of Object.entries(state.participants)) {
      if(!p || p.expires_at<=now) { delete state.participants[id]; delete state.tracks[id]; }
    }
    if(!state.participants[participant.participant_id] && Object.keys(state.participants).length>=40) return {ok:false,reason:"room_full"};
    state.participants[participant.participant_id]=participant;
    state.tracks[participant.participant_id]=state.tracks[participant.participant_id] ?? [];
    await this.state.storage.put("room-state",state);
    return {ok:true};
  }
  async replaceSessions(participantId, producerId, consumerId, identityHash) {
    const state=await this.snapshot();
    const participant=state.participants[participantId];
    if(!participant || participant.identity_hash!==identityHash || participant.producer_session_id || participant.consumer_session_id) return {ok:false};
    participant.producer_session_id=producerId;
    participant.consumer_session_id=consumerId;
    await this.state.storage.put("room-state",state);
    return {ok:true};
  }
  async getParticipant(sessionId, identityHash) {
    const state=await this.snapshot();
    const participant=Object.values(state.participants).find(p =>
      p && p.expires_at>Date.now() && p.identity_hash===identityHash &&
      (p.producer_session_id===sessionId || p.consumer_session_id===sessionId)
    );
    return participant ?? null;
  }
  async recordTracks(sessionId, identityHash, tracks) {
    const state=await this.snapshot();
    const pair=Object.entries(state.participants).find(([,p]) =>
      p && p.expires_at>Date.now() && p.identity_hash===identityHash && p.producer_session_id===sessionId
    );
    if(!pair) return {ok:false};
    const [participantId,participant]=pair;
    if(participant.role!=="teacher") return {ok:false,reason:"publish_forbidden"};
    const cleanTracks=tracks.map(t=>({track_name:t.track_name,mid:t.mid,producer_session_id:sessionId}));
    const existing=state.tracks[participantId] ?? [];
    const byName=new Map(existing.map(track=>[track.track_name,track]));
    for(const track of cleanTracks) byName.set(track.track_name,track);
    state.tracks[participantId]=[...byName.values()];
    await this.state.storage.put("room-state",state);
    return {ok:true};
  }
  async removeTracks(sessionId, identityHash, mids) {
    const state=await this.snapshot();
    const pair=Object.entries(state.participants).find(([,p]) =>
      p && p.identity_hash===identityHash && p.producer_session_id===sessionId
    );
    if(!pair) return {ok:false};
    const [participantId]=pair;
    const remove=new Set(mids);
    state.tracks[participantId]=(state.tracks[participantId] ?? []).filter(track=>!remove.has(track.mid));
    await this.state.storage.put("room-state",state);
    return {ok:true};
  }
  async leave(sessionId, identityHash) {
    const state=await this.snapshot();
    const pair=Object.entries(state.participants).find(([,p]) =>
      p && p.identity_hash===identityHash &&
      (p.participant_id===sessionId || p.producer_session_id===sessionId || p.consumer_session_id===sessionId)
    );
    if(!pair) return {ok:false};
    const [participantId]=pair;
    delete state.participants[participantId];
    delete state.tracks[participantId];
    await this.state.storage.put("room-state",state);
    return {ok:true};
  }
  async listTracks() {
    const state=await this.snapshot();
    const now=Date.now();
    for(const [id,p] of Object.entries(state.participants)) {
      if(!p || p.expires_at<=now) { delete state.participants[id]; delete state.tracks[id]; }
    }
    await this.state.storage.put("room-state",state);
    return {
      participants:Object.values(state.participants).map(({role,display_name})=>({role,display_name})),
      published_tracks:Object.values(state.tracks).flat()
    };
  }
}
export default {
  async fetch(request,env) {
    const headers=corsHeaders(request,env);
    if(request.method==="OPTIONS") return new Response(null,{status:204,headers});
    const url=new URL(request.url);
    if(url.pathname==="/health" && request.method==="GET") return json({ok:true,service:"frahoosh-realtime-sfu-gateway"},200,headers);
    if(!url.pathname.startsWith("/api/")) return fail("مسیر درخواست پیدا نشد.",404,headers);
    if(request.method!=="POST") return fail("فقط درخواست POST پذیرفته می‌شود.",405,headers);
    const origin=request.headers.get("Origin") ?? "";
    if(origin && !headers["Access-Control-Allow-Origin"]) return fail("مبدأ درخواست مجاز نیست.",403,headers);
    const body=await request.json().catch(()=>null);
    if(!body || typeof body!=="object" || Array.isArray(body)) return fail("بدنهٔ درخواست معتبر نیست.",400,headers);
    try {
      if(url.pathname==="/api/join") {
        const auth=await authorize(request,env,body);
        if(auth.response) return new Response(auth.response.body,{status:auth.response.status,headers:{...headers,"Content-Type":"application/json; charset=utf-8"}});
        const roomId=Number(auth.room.id), scheduleId=Number(auth.room.schedule_entry_id ?? body.schedule_entry_id);
        if(!Number.isSafeInteger(roomId)||roomId<1||!Number.isSafeInteger(scheduleId)||scheduleId<1) return fail("شناسهٔ کلاس یا زنگ معتبر نیست.",403,headers);
        const identityHash=await digest(auth.bearer);
        const roomKey=await digest(String(auth.profile.tenant_school_id)+":"+tehranSessionDate()+":"+roomId+":"+scheduleId);
        const stub=env.CLASSROOM_ROOMS.getByName(roomKey);
        const participantId=crypto.randomUUID();
        const participant={participant_id:participantId,identity_hash:identityHash,role:auth.role,display_name:auth.role==="student"?"دانش‌آموز":(clean(auth.profile.display_name)||auth.role),room_id:roomId,schedule_entry_id:scheduleId,active_role:auth.role,school_id:auth.profile.tenant_school_id,expires_at:Date.now()+3*60*60*1000};
        const joined=await stub.join(participant);
        if(!joined.ok) return fail("ظرفیت این کلاس تکمیل شده است.",429,headers);
        let producerSessionId, consumerSessionId;
        try {
          const sfu=new RealtimeSfuClient(env);
          producerSessionId=await sfu.createSession();
          consumerSessionId=await sfu.createSession();
        } catch(error) {
          await stub.leave(participantId,identityHash);
          throw error;
        }
        const replaced=await stub.replaceSessions(participantId,producerSessionId,consumerSessionId,identityHash);
        if(!replaced.ok) return fail("ساخت نشست‌های رسانه‌ای کامل نشد؛ دوباره تلاش کنید.",502,headers);
        const roomState=await stub.listTracks();
        return json({ok:true,participant_id:participantId,producer_session_id:producerSessionId,consumer_session_id:consumerSessionId,room_key:roomKey,room:{id:roomId,schedule_entry_id:scheduleId,title:auth.room.title,subject:auth.room.subject,class_name:auth.room.class_name},role:auth.role,participants:roomState.participants,published_tracks:roomState.published_tracks},200,headers);
      }
      const bearer=clean(request.headers.get("Authorization")).replace(/^Bearer\s+/i,"");
      if(!bearer) return fail("ابتدا وارد سامانه شوید.",401,headers);
      const sessionId=clean(body.session_id);
      const sessionKind=clean(body.session_kind);
      const roomKey=clean(body.room_key);
      if(!/^[a-f0-9]{64}$/.test(roomKey)||!sessionId||sessionId.length>512||!["producer","consumer"].includes(sessionKind)) return fail("شناسهٔ نشست معتبر نیست.",400,headers);
      const identityHash=await digest(bearer);
      const stub=env.CLASSROOM_ROOMS.getByName(roomKey);
      const participant=await stub.getParticipant(sessionId,identityHash);
      if(!participant || (sessionKind==="producer" && participant.producer_session_id!==sessionId) || (sessionKind==="consumer" && participant.consumer_session_id!==sessionId)) return fail("نشست کلاس معتبر نیست یا پایان یافته است.",403,headers);
      const currentAuthorization=await authorize(request,env,{
        room_id:participant.room_id,
        schedule_entry_id:participant.schedule_entry_id,
        active_role:participant.active_role
      });
      if(currentAuthorization.response) return new Response(currentAuthorization.response.body,{status:currentAuthorization.response.status,headers:{...headers,"Content-Type":"application/json; charset=utf-8"}});
      if(currentAuthorization.role!==participant.role || String(currentAuthorization.profile.tenant_school_id)!==String(participant.school_id)) {
        return fail("مجوز ورود به این کلاس تغییر کرده است؛ دوباره وارد شوید.",403,headers);
      }
      const sfu=new RealtimeSfuClient(env);
      if(url.pathname==="/api/tracks/new") {
        if(!Array.isArray(body.tracks)||!body.tracks.length||body.tracks.length>3) return fail("فهرست رسانه معتبر نیست.",400,headers);
        if(body.tracks.some(t=>!t || typeof t.trackName!=="string" || t.trackName.length>80 || (t.location==="local" && (typeof t.mid!=="string" || t.mid.length>16)) || (t.location==="remote" && (typeof t.sessionId!=="string" || !t.sessionId)))) return fail("شناسهٔ رسانه معتبر نیست.",400,headers);
        const local=body.tracks.filter(t=>t?.location==="local");
        const remote=body.tracks.filter(t=>t?.location==="remote");
        if(local.length+remote.length!==body.tracks.length || (local.length && remote.length)) return fail("نوع مسیر رسانه مجاز نیست.",400,headers);
        if(local.length) {
          if(sessionKind!=="producer" || participant.role!=="teacher") return fail("ارسال صدا و تصویر فقط با اجازهٔ دبیر امکان‌پذیر است.",403,headers);
          if(!body.session_description || body.session_description.type!=="offer" || typeof body.session_description.sdp!=="string" || body.session_description.sdp.length>100000) return fail("پیشنهاد اتصال رسانه معتبر نیست.",400,headers);
          const allowedTeacherTracks=new Set(["teacher-audio","teacher-camera","teacher-screen"]);
          if(local.some(t=>!allowedTeacherTracks.has(t.trackName))) return fail("نوع رسانهٔ ارسالی در این کلاس مجاز نیست.",403,headers);
          const result=await sfu.addTracks(sessionId,{sessionDescription:body.session_description,tracks:local});
          const resultTracks=Array.isArray(result.tracks)?result.tracks:[];
          const stored=await stub.recordTracks(sessionId,identityHash,local.map(t=>({
            track_name:t.trackName,
            mid:resultTracks.find(item=>item?.trackName===t.trackName)?.mid || t.mid
          })));
          if(!stored.ok) return fail("ثبت مجوز انتشار رسانه انجام نشد.",403,headers);
          return json({ok:true,...result},200,headers);
        }
        if(sessionKind!=="consumer" || remote.some(t=>typeof t.sessionId!=="string" || !t.sessionId)) return fail("درخواست دریافت رسانه معتبر نیست.",400,headers);
        const state=await stub.listTracks();
        const allowed=new Map(state.published_tracks.map(t=>[t.track_name,t.producer_session_id]));
        if(remote.some(t=>allowed.get(t.trackName)!==t.sessionId)) return fail("درخواست دریافت رسانهٔ منتشرنشده مجاز نیست.",403,headers);
        const result=await sfu.addTracks(sessionId,{tracks:remote});
        return json({ok:true,...result},200,headers);
      }
      if(url.pathname==="/api/tracks/close") {
        if(!Array.isArray(body.mids)||body.mids.length>3 || body.mids.some(mid=>typeof mid!=="string")) return fail("فهرست رسانه معتبر نیست.",400,headers);
        const result=await sfu.closeTracks(sessionId,body.mids);
        if(sessionKind==="producer" && body.mids.length) await stub.removeTracks(sessionId,identityHash,body.mids);
        return json({ok:true,...result},200,headers);
      }
      if(url.pathname==="/api/renegotiate") {
        if(sessionKind!=="consumer" || !body.session_description || body.session_description.type!=="answer" || typeof body.session_description.sdp!=="string") return fail("پاسخ مذاکرهٔ رسانه معتبر نیست.",400,headers);
        await sfu.renegotiate(sessionId,body.session_description);
        return json({ok:true},200,headers);
      }
      if(url.pathname==="/api/room-state") return json({ok:true,...await stub.listTracks()},200,headers);
      if(url.pathname==="/api/leave") {
        await sfu.closeTracks(participant.producer_session_id,Array.isArray(body.producer_mids)?body.producer_mids:[]);
        await sfu.closeTracks(participant.consumer_session_id,Array.isArray(body.consumer_mids)?body.consumer_mids:[]);
        await stub.leave(sessionId,identityHash);
        return json({ok:true},200,headers);
      }
      return fail("مسیر درخواست پیدا نشد.",404,headers);
    } catch(error) {
      const status=Number.isInteger(error?.status)?error.status:502;
      return fail(status===503?"سرویس کلاس موقتاً در دسترس نیست.":"انجام عملیات کلاس آنلاین ناموفق بود.",status,headers);
    }
  }
};
