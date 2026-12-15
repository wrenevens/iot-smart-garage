// Each Dashboard socket owns its session. Only widget values leave this module.
const groups = ['overview','controls','climate','history','forecast','chat','alerts','emails']
const auth = ['login','signup']
const commands = {open:['gate','OPEN'],close:['gate','CLOSE'],on:['fan','ON'],off:['fan','OFF']}
const minute = 60000
const when = at => new Date(at).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})
const clean = value => String(value).replaceAll('<','‹').replaceAll('>','›')

async function api(action,body,token) {
  const headers = {'content-type':'application/json'}
  if (token) headers.authorization = 'Bearer ' + token
  const res = await fetch('http://127.0.0.1:1880/garage-api/' + action,{
    method:'POST', headers, body:JSON.stringify(body), signal:AbortSignal.timeout(35000), redirect:'error'
  })
  const data = await res.json()
  if (!res.ok) throw Object.assign(new Error('API'),{status:res.status,detail:data.error})
  return data
}

function series(points,hours) {
  const step = hours > 6 ? 10*minute : minute
  const bins = new Map()
  for (const p of points) {
    const x = Math.floor(p.at/step)*step
    const bin = bins.get(x) || {sum:0,n:0}
    bin.sum += p.temp
    bin.n++
    bins.set(x,bin)
  }
  return [...bins].map(([at,b])=>({at,temp:+(b.sum/b.n).toFixed(2)}))
}

function render(session,state,put,now) {
  const s = state || {}
  const env = now-s.env?.at < 90000 ? s.env : null
  const entry = now-s.entry?.at < 10000 ? s.entry : null
  const out = s.deviceOnline !== false && entry ? s.outputs : null
  const mode = v => ({ON:'Bật',OFF:'Tắt',OPEN:'Mở',CLOSE:'Đóng'})[v] || '—'
  put('account', session.email)
  put('network', 'MQTT ' + (s.online?'đã kết nối':'mất kết nối') + ' · ESP32 ' +
    (s.deviceOnline===true?'online':s.deviceOnline===false?'offline':'chưa rõ') + ' · ' + (s.storage||'Chờ lưu'))
  put('entry', !entry?'Chờ cảm biến':entry.error ? (entry.error==='no_echo'?'Không có tín hiệu Echo':'Ngoài tầm đo'):
    entry.distance+' cm · '+(entry.has_car?'Có xe đang chờ':'Cổng trống'))
  put('outputs', out ? 'Đèn '+(out.light?'bật':'tắt')+' · Quạt '+mode(out.fan)+' · Barie '+mode(out.gate):'Chờ ESP32 phản hồi')
  put('last', 'Barie '+mode(s.gate)+' · Quạt '+mode(s.fan))
  put('temperature',env?.temp ?? null)
  put('humidity',env?.hum ?? null)
  put('reading',env ? (env.temp>38?'Quá nhiệt':'Trong ngưỡng')+' · '+when(env.at):'Chưa có số đo mới')
  const f = now-s.forecast?.at < 600000 ? s.forecast : null
  const values = f?.values || []
  put('predicted',values.map((temp,i)=>({at:f.at+300000*(i+1),temp})))
  const delta = values[5] - (env?.temp ?? values[0])
  put('trend',f ? 'Sau 30 phút '+values[5].toFixed(1)+' °C · '+(Math.abs(delta)<0.1?'Ổn định':delta>0?'Tăng':'Giảm')+
    (values.some(v=>v>38)?' · Có thể vượt 38 °C':' · Trong ngưỡng') : s.forecastInfo || 'Chờ đủ 12 khoảng đo')
  for (const key of ['alerts','emails']) {
    put(key,(s[key]||[]).map(row=>({
      'Thời gian':when(row.at),'Nội dung':(key==='alerts'?row.temp+' °C · ':row.day+' · ')+row.text,
      'Kết quả':row.sent?'Đã gửi':'Lỗi'
    })))
  }
  const from = now-session.hours*3600000
  const merged = new Map()
  for (const p of [...session.rows,...(s.history||[])]) {
    if (p.at>=from) merged.set(Math.floor(p.at/minute),p)
  }
  const points = [...merged.values()].sort((a,b)=>a.at-b.at)
  put('measured',series(points,session.hours))
  put('range',session.hours+' giờ · '+points.length+' phút có dữ liệu'+(session.hours>6?' · Trung bình 10 phút':'')+
    (session.warning || ''))
}

function createDashboard(call=api) {
  const sessions = new Map()
  return async function handle(msg,read,send) {
    const id = msg._client?.socketId
    const emit = (socket,key,payload) => send(key,{_client:{socketId:socket},payload})
    function close(socket,reason) {
      sessions.delete(socket)
      emit(socket,'control',{groups:{show:auth,hide:groups}})
      for(const key of ['dialog','alerts','emails','measured','predicted']) emit(socket,key,[])
      for(const key of ['account','network','entry','outputs','last','reading','trend','range','feedback']) emit(socket,key,'—')
      for(const key of ['temperature','humidity']) emit(socket,key,null)
      emit(socket,'notice',reason)
    }
    function paint(socket,s) {
      if (!s.token || sessions.get(socket)!==s) return
      if (s.exp<=Date.now()) return close(socket,'Phiên hết hạn. Vui lòng đăng nhập lại.')
      render(s,read(),(key,value)=>{
        const hash=JSON.stringify(value)
        if (s.cache[key]===hash) return
        s.cache[key]=hash
        emit(socket,key,value)
      },Date.now())
    }
    if (!id) {
      if (msg.topic==='tick') for(const [socket,s] of sessions) paint(socket,s)
      return
    }
    const action = msg.topic
    const put = (key,value)=>emit(id,key,value)
    if (!action && msg.payload==='lost') return void sessions.delete(id)
    if (!action && msg.payload==='connect') return close(id,'Đăng nhập bằng email đã xác nhận.')
    if (action==='logout') return close(id,'Đã đăng xuất.')
    let s = sessions.get(id)
    const current=()=>sessions.get(id)===s
    async function history(hours) {
      const version=++s.version
      s.hours=hours
      s.warning=' · Đang tải…'
      s.rows=[]
      paint(id,s)
      try {
        const data=await call('history',{hours},s.token)
        if (!current() || version!==s.version) return
        s.rows=data.history
        s.warning=''
      } catch(e) {
        if (!current() || version!==s.version) return
        if (e.status===401) throw e
        s.warning=' · Lỗi Supabase, chỉ có dữ liệu trực tiếp'
      }
      paint(id,s)
    }
    try {
      if (auth.includes(action)) {
        const email=String(msg.payload?.email||'').trim()
        s={email:clean(email),hours:1,version:0,cache:{},rows:[],dialog:[]}
        sessions.set(id,s)
        put('notice','Đang xác thực…')
        const data=await call(action,{email,password:msg.payload?.password})
        if (!current()) return
        if (data.verify) return close(id,'Hãy xác nhận email rồi đăng nhập.')
        const exp=JSON.parse(Buffer.from(data.token.split('.')[1],'base64url')).exp*1000
        if (!Number.isFinite(exp) || exp<=Date.now()) throw Error('JWT')
        s.exp=exp
        s.token=data.token
        put('control',{groups:{show:groups,hide:auth}})
        // Wait for Dashboard to mount hidden tables before sending scoped values.
        await new Promise(resolve=>setTimeout(resolve,300))
        if (!current()) return
        s.cache={}
        put('feedback','Đã đăng nhập')
        put('dialog',[])
        return await history(1)
      }
      if (!s?.token || s.exp<=Date.now()) return close(id,'Vui lòng đăng nhập lại.')
      if (['1','6','24','168','refresh'].includes(action)) return await history(action==='refresh'?s.hours:Number(action))
      if (Object.hasOwn(commands,action)) {
        const [device,value]=commands[action]
        await call('command',{device,value},s.token)
        if (current()) put('feedback','Đã tiếp nhận lệnh. Kiểm tra phản hồi ESP32.')
      } else if (action==='ask') {
        const question=String(msg.payload?.question||'').trim()
        if (!question || s.busy) return
        s.busy=true
        put('feedback','Gemini đang trả lời…')
        try {
          const {answer}=await call('chat',{question},s.token)
          if (!current()) return
          s.dialog=[{'Câu hỏi':clean(question),'Gemini':clean(answer)},...s.dialog].slice(0,20)
          put('dialog',s.dialog)
          put('feedback','Đã nhận câu trả lời')
        } finally { s.busy=false }
      }
    } catch(e) {
      if (!current()) return
      const error=clean(e.detail || 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.')
      if (!s?.token || e.status===401) close(id,error)
      else put('feedback',error)
    }
  }
}
module.exports={createDashboard}
