const STUN_SERVERS = [{ urls: "stun:stun.cloudflare.com:3478" }];

export class FrahooshRealtimeClassClient {
  constructor({ gatewayUrl, getAccessToken, onRemoteTrack=()=>{}, onConnectionState=()=>{} }) {
    this.gatewayUrl=String(gatewayUrl ?? "").replace(/\/$/,"");
    this.getAccessToken=getAccessToken;
    this.onRemoteTrack=onRemoteTrack;
    this.onConnectionState=onConnectionState;
    this.joinInfo=null;
    this.producer=null;
    this.consumer=null;
    this.localStream=null;
    this.screenStream=null;
    this.localStreams=new Set();
    this.subscribed=new Set();
    this.closed=false;
  }

  async join({roomId,scheduleEntryId,activeRole}) {
    const result=await this.#request("/api/join",{
      room_id:Number(roomId),
      schedule_entry_id:Number(scheduleEntryId),
      active_role:activeRole
    });
    this.joinInfo=result;
    this.producer=this.#peer("producer");
    this.consumer=this.#peer("consumer");
    this.consumer.addEventListener("track",event=>{
      if(!this.closed) this.onRemoteTrack(event.track,event.streams?.[0] ?? new MediaStream([event.track]));
    });
    return result;
  }

  async startTeacherAudio() {
    this.#assertJoined();
    if(this.joinInfo.role!=="teacher") throw new Error("فقط دبیر می‌تواند رسانه منتشر کند.");
    if(this.localStream) return this.localStream;
    const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
    this.localStream=stream;
    this.localStreams.add(stream);
    await this.#publish(stream.getAudioTracks().map(track=>({track,name:"teacher-audio"})));
    return stream;
  }

  async publishCamera() {
    this.#assertJoined();
    if(this.joinInfo.role!=="teacher") throw new Error("فقط دبیر می‌تواند دوربین را منتشر کند.");
    const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:true});
    this.localStreams.add(stream);
    await this.#publish(stream.getVideoTracks().map(track=>({track,name:"teacher-camera"})));
    return stream;
  }

  async publishScreen() {
    this.#assertJoined();
    if(this.joinInfo.role!=="teacher") throw new Error("فقط دبیر می‌تواند صفحه را منتشر کند.");
    const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
    this.screenStream=stream;
    this.localStreams.add(stream);
    await this.#publish(stream.getVideoTracks().map(track=>({track,name:"teacher-screen"})));
    stream.getVideoTracks()[0]?.addEventListener("ended",()=>this.stopScreenShare().catch(()=>{}),{once:true});
    return stream;
  }

  async stopScreenShare() {
    const stream=this.screenStream;
    if(!stream) return;
    this.screenStream=null;
    const track=stream.getVideoTracks()[0];
    try {
      const transceiver=this.producer?.getTransceivers().find(item=>item.sender.track===track);
      if(transceiver?.mid && this.joinInfo && !this.closed) {
        await this.#request("/api/tracks/close",{...this.#sessionBody("producer"),mids:[transceiver.mid]});
      }
    } finally {
      for(const item of stream.getTracks()) item.stop();
      this.localStreams.delete(stream);
    }
  }

  async refreshSubscriptions() {
    this.#assertJoined();
    const snapshot=await this.#request("/api/room-state",this.#sessionBody("consumer"));
    const newTracks=snapshot.published_tracks.filter(track=>
      !this.subscribed.has(track.producer_session_id+":"+track.track_name)
    );
    if(!newTracks.length) return snapshot;
    const tracks=newTracks.map(track=>({
      location:"remote",
      sessionId:track.producer_session_id,
      trackName:track.track_name
    }));
    const response=await this.#request("/api/tracks/new",{
      ...this.#sessionBody("consumer"),
      tracks
    });
    for(const track of newTracks) this.subscribed.add(track.producer_session_id+":"+track.track_name);
    if(response.requiresImmediateRenegotiation && response.sessionDescription) {
      await this.consumer.setRemoteDescription(response.sessionDescription);
      const answer=await this.consumer.createAnswer();
      await this.consumer.setLocalDescription(answer);
      await this.#request("/api/renegotiate",{
        ...this.#sessionBody("consumer"),
        session_description:{type:"answer",sdp:answer.sdp}
      });
    }
    return snapshot;
  }

  async leave() {
    if(!this.joinInfo || this.closed) return;
    const info=this.joinInfo;
    this.closed=true;
    try {
      await this.#request("/api/leave",{
        ...this.#sessionBody("consumer"),
        producer_mids:this.producer?.getTransceivers().map(t=>t.mid).filter(Boolean) ?? [],
        consumer_mids:this.consumer?.getTransceivers().map(t=>t.mid).filter(Boolean) ?? []
      });
    } finally {
      this.producer?.close();
      this.consumer?.close();
      for(const stream of this.localStreams) for(const track of stream.getTracks()) track.stop();
      this.localStreams.clear();
      this.joinInfo=null;
    }
  }

  async #publish(namedTracks) {
    if(!namedTracks.length) return;
    const peer=this.producer;
    for(const {track} of namedTracks) peer.addTransceiver(track,{direction:"sendonly"});
    const offer=await peer.createOffer();
    await peer.setLocalDescription(offer);
    const transceivers=peer.getTransceivers().filter(t=>t.sender.track && namedTracks.some(item=>item.track===t.sender.track));
    const tracks=namedTracks.map(({track,name})=>{
      const transceiver=transceivers.find(t=>t.sender.track===track);
      if(!transceiver?.mid) throw new Error("شناسهٔ رسانه در مرورگر ایجاد نشد.");
      return {location:"local",mid:transceiver.mid,trackName:name};
    });
    const answer=await this.#request("/api/tracks/new",{
      ...this.#sessionBody("producer"),
      session_description:{type:"offer",sdp:offer.sdp},
      tracks
    });
    if(answer.sessionDescription?.type!=="answer") throw new Error("پاسخ رسانه‌ای SFU معتبر نیست.");
    await peer.setRemoteDescription(answer.sessionDescription);
  }

  #peer(kind) {
    const peer=new RTCPeerConnection({bundlePolicy:"max-bundle",iceServers:STUN_SERVERS});
    peer.addEventListener("connectionstatechange",()=>this.onConnectionState(kind,peer.connectionState));
    return peer;
  }

  #sessionBody(kind) {
    if(!this.joinInfo) throw new Error("ابتدا باید وارد کلاس شوید.");
    return {
      session_id:kind==="producer"?this.joinInfo.producer_session_id:this.joinInfo.consumer_session_id,
      session_kind:kind,
      room_key:this.joinInfo.room_key
    };
  }

  async #request(path,body) {
    const token=await this.getAccessToken?.();
    if(!token) throw new Error("نشست ورود سامانه معتبر نیست.");
    const response=await fetch(this.gatewayUrl+path,{
      method:"POST",
      headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},
      body:JSON.stringify(body)
    });
    const result=await response.json().catch(()=>({}));
    if(!response.ok || result.ok===false) throw new Error(result.message || "ارتباط کلاس آنلاین ناموفق بود.");
    return result;
  }

  #assertJoined() {
    if(!this.joinInfo || this.closed) throw new Error("ابتدا باید وارد کلاس شوید.");
  }
}
