const test = require('node:test')
const assert = require('node:assert/strict')
const {createBackend} = require('../node-red/backend.cjs')
const flows = require('../node-red/flows.json')
const AsyncFunction = (async () => {}).constructor
const find = id => flows.find(n => n.id === id)
const config = {
  SUPABASE_URL:'https://project.supabase.co', SUPABASE_SECRET_KEY:'fake',
  NTFY_TOPIC:'test-only',
  GMAIL_USER:'garage@example.com', GMAIL_APP_PASSWORD:'fake'
}
function harness(options = {}) {
  const writes = [], mail = [], pushes = [], queries = [], global = new Map(), contexts = new Map()
  const ok = data => ({ok:true, json:async () => data})
  async function request(url, init) {
    const {hostname,pathname,searchParams} = new URL(url)
    if (hostname === 'ntfy.sh') {
      pushes.push(init)
      return {ok: !options.pushFail}
    }
    assert.equal(hostname,'project.supabase.co')
    assert.equal(init.headers.apikey,'fake')
    if (options.offline) throw Error('offline')
    if (init.method === 'POST') {
      writes.push({path:pathname,row:JSON.parse(init.body)})
      return ok([{id:writes.length}])
    }
    if (pathname === '/auth/v1/admin/users') {
      const u = {email:'a@example.com',email_confirmed_at:'ok'}
      return ok({users:[u,u,{email:'unconfirmed@example.com'},
        {...u,email:'blocked@example.com',banned_until:'2099-01-01'},
        {...u,email:'removed@example.com',deleted_at:'2026-01-01'},
        {...u,email:'demo@example.com',app_metadata:{garage_role:'demo'}},
        {...u,email:'b@example.com'}]})
    }
    queries.push(searchParams)
    return ok(searchParams.get('offset')==='0' ? [{temp:30,hum:60},{temp:40,hum:80}] : [])
  }
  function smtp(settings) {
    assert.equal(settings.host,'smtp.gmail.com')
    assert.equal(settings.secure,true)
    return {async sendMail(data) {
      mail.push(data)
      if (data.to===options.failRecipient) throw Error('failed')
      return {accepted:[data.to]}
    }}
  }
  global.set('garageBackend',createBackend(config,request,smtp))
  async function run(id,msg) {
    if (!contexts.has(id)) contexts.set(id,new Map())
    const fn = new AsyncFunction('msg','global','context','node',find(id).func)
    return fn(msg,global,contexts.get(id),{status(){},warn(){}})
  }
  async function measure(temp, retain=false, source='dht11') {
    let msg = {topic:'parking/basement/env',retain,payload:{source,temp,hum:70}}
    for (const id of ['garage_save','garage_save_http','garage_receipt','garage_logs']) {
      msg = await run(id,msg)
      if (!msg) break
    }
  }
  return {measure,writes,pushes,mail,queries,state:()=>global.get('garage19'),
    daily:async()=>run('garage_mail_http',await run('garage_mail',{}))}
}

test('ID 6: chỉ ghi DHT11 thật, kèm thời gian nhận',async()=>{
  const h=harness()
  await h.measure(39,true)
  await h.measure(41,false,'test')
  await h.measure(51)
  await h.measure(38)
  assert.equal(h.pushes.length,0)
  assert.equal(h.writes.length,1)
  const {path,row}=h.writes[0]
  assert.equal(path,'/rest/v1/env_logs')
  assert.deepEqual(Object.keys(row).sort(),['created_at','hum','temp'])
  assert.ok(Date.parse(row.created_at))
  assert.equal(row.temp,38)
})

test('Chatbot tóm tắt đủ 24 giờ từ Supabase và phân biệt không có bản ghi',async()=>{
  const now=Date.UTC(2026,11,15,12)
  const calls=[]
  const backend=createBackend(config,async(url)=>{
    calls.push(new URL(url))
    return {ok:true,json:async()=>[
      {created_at:new Date(now-3900000).toISOString(),temp:29},
      {created_at:new Date(now-60000).toISOString(),temp:39}
    ]}
  })
  const summary=await backend.summarizeRecentDay(now)
  assert.equal(summary.status,'available')
  assert.equal(summary.count,2)
  assert.equal(summary.minTemp,29)
  assert.equal(summary.maxTemp,39)
  assert.equal(summary.meanTemp,34)
  assert.equal(summary.hotCount,1)
  assert.equal(summary.hourly.length,2)
  assert.deepEqual(summary.hourly.map(b=>b.meanTemp),[29,39])
  assert.match(calls[0].searchParams.getAll('created_at')[0],/^gte\./)
  assert.match(calls[0].searchParams.getAll('created_at')[1],/^lte\./)

  const empty=createBackend(config,async()=>({ok:true,json:async()=>[]}))
  assert.deepEqual((await empty.summarizeRecentDay(now)).status,'missing')
})

test('ID 8: một lần mỗi đợt, liên kết đúng env_log_id',async()=>{
  const h=harness()
  await Promise.all([38,39,40,38,39].map(t=>h.measure(t)))
  assert.equal(h.pushes.length,2)
  const alerts=h.writes.filter(w=>w.path.endsWith('/alert_logs'))
  assert.equal(alerts.length,2)
  for(const {row} of alerts) assert.equal(h.writes[row.env_log_id-1].row.temp,39)
  assert.equal(h.state().alerts.length,2)
})

test('ID 8: vẫn cảnh báo khi mất Supabase, thử lại nếu ntfy lỗi',async()=>{
  const opts={offline:true,pushFail:true}, h=harness(opts)
  await h.measure(40)
  opts.pushFail=false
  await h.measure(41)
  await h.measure(42)
  assert.equal(h.pushes.length,2)
  assert.equal(h.state().storage,'Lỗi lưu Supabase')
  assert.equal(h.state().alerts[0].sent,true)
})

test('ID 9: phân trang, giờ Việt Nam, lọc email và gửi riêng từng người',async()=>{
  const h=harness()
  const result=await h.daily()
  assert.equal(result.payload.sent,true)
  assert.equal(h.queries.length,2)
  assert.ok(h.queries.every(q=>!q.has('device_id')))
  assert.deepEqual(Object.keys(h.writes[0].row).sort(),['period_end','period_start'])
  assert.match(h.queries[0].getAll('created_at')[0],/T00:00:00\+07:00$/)
  assert.deepEqual(h.mail.map(m=>m.to),['a@example.com','b@example.com'])
  assert.match(h.mail[0].html,/35.0 °C/)
  assert.match(h.mail[0].text,/70.0% · 1 mẫu/)
  assert.equal(h.writes[0].path,'/rest/v1/daily_reports')
  assert.equal(h.writes[2].row.report_id,1)
  assert.doesNotMatch(JSON.stringify(result),/@example/)
})

test('ID 9: lỗi một địa chỉ vẫn gửi cho người tiếp theo',async()=>{
  const h=harness({failRecipient:'a@example.com'})
  const result=await h.daily()
  assert.equal(result.payload.sent,false)
  assert.match(result.payload.text,/1\/2/)
  assert.deepEqual(h.writes.slice(1).map(w=>w.row.status),['failed','sent'])
})

test('FastAPI chỉ dùng cho dự báo, lịch gửi đúng 22 giờ',()=>{
  assert.doesNotMatch(JSON.stringify(flows),/\/environment|\/daily-report|GARAGE_SERVICE_TOKEN/)
  assert.equal(find('garage_daily').crontab,'00 22 * * *')
  for(const item of flows) for(const id of item.wires?.flat()||[]) assert.ok(find(id),id)
})
