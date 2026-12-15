// node --test tests/history.test.cjs. Chạy trực tiếp mã Function của flow, không cần broker.
const test = require('node:test')
const assert = require('node:assert/strict')
const flows = require('../node-red/flows.json')
const nodeById = id => flows.find(n => n.id === id)
const minute = 60000
const step = 5 * minute
const origin = Date.UTC(2026, 11, 14, 6, 15)
const now = origin + 4 * minute
function harness(random = Math.random) {
  const context = new Map(), global = new Map(), flow = new Map(), sent = []
  const env = new Map(Object.entries({
    SUPABASE_URL:'https://example.supabase.co', SUPABASE_SECRET_KEY:'fake',
    PREDICT_URL:'http://localhost:8000/predict'
  }))
  const node = { status(){}, send(x){sent.push(x)} }
  const math = Object.assign(Object.create(Math),{random})
  class Clock extends Date { static now(){return now} }
  function run(id,msg) {
    const fn = new Function('msg','node','context','global','flow','env','Date','Math',nodeById(id).func)
    return fn(msg,node,context,global,flow,env,Clock,math)
  }
  return {run, sent, state:()=>global.get('garage19')}
}

test('Khởi động lấy đủ 12 khoảng đã khép, bỏ khoảng đang đo, không đảo thứ tự',()=>{
  const {run,sent}=harness()
  run('garage_collect',{topic:'clock'})
  const req=run('garage_query',sent[0][1])[0]
  assert.ok(!new URL(req.url).searchParams.has('device_id'))
  assert.equal(req.range.start,origin-12*step)
  assert.equal(req.range.end,now)
  const raw=[{at:now,temp:48}]
  for(let i=0;i<12;i++){
    const t=origin-(12-i)*step
    raw.push({at:t,temp:18+i},{at:t+minute,temp:22+i})
  }
  const data=raw.sort((a,b)=>b.at-a.at).map(p=>({created_at:new Date(p.at).toISOString(),temp:p.temp}))
  const seed=run('garage_rows',{...req,payload:data,statusCode:200})[2]
  const forecast=run('garage_collect',seed)[0]
  assert.deepEqual(forecast.payload.history,Array.from({length:12},(_,i)=>20+i))
  assert.equal(forecast.at,origin)
})

test('Không dự báo khi thiếu một khoảng. Dữ liệu đến trong lúc tải được giữ lại',()=>{
  const {run,state}=harness()
  run('garage_collect',{topic:'parking/basement/env',payload:{temp:31,hum:65,source:'dht11'}})
  const rows=Array.from({length:11},(_,i)=>({at:origin-(i+1)*step,temp:29}))
  rows.push({at:now-500,temp:20})
  assert.equal(run('garage_collect',{restoreRows:rows}),undefined)
  assert.match(state().forecastInfo,/11\/12/)
  assert.equal(state().history.at(-1).temp,31)
})

test('Giới hạn khoảng hợp lệ, phân trang, gộp phút, không sửa lịch sử chung',()=>{
  const {run,state}=harness()
  assert.equal(run('garage_query',{req:{},input:{hours:999}})[1].statusCode,400)
  const req=run('garage_query',{req:{},input:{hours:168}})[0]
  assert.equal(req.range.start,now-168*3600000)
  const rows=Array.from({length:1100},(_,i)=>({created_at:new Date(now-i*minute).toISOString(),temp:28}))
  const page=run('garage_rows',{...req,payload:rows.slice(0,1000),statusCode:206,headers:{'content-range':'0-999/1100'}})[1]
  assert.ok(!new URL(page.url).searchParams.has('device_id'))
  assert.match(page.url,/offset=1000$/)
  const result=run('garage_rows',{...page,statusCode:206,payload:rows.slice(1000),headers:{'content-range':'1000-1099/1100'}})[0]
  assert.equal(result.payload.history.length,1100)
  assert.equal(result.payload.history[0].at,now-1099*minute)
  assert.equal(state(),undefined)
})

test('Mất Supabase lúc khởi động có thể thử lại mà không tự tạo số đo',()=>{
  const {run,sent,state}=harness()
  run('garage_collect',{topic:'clock'})
  run('garage_collect',{restoreFailed:true})
  run('garage_collect',{topic:'clock'})
  assert.equal(sent.filter(event=>event[1]?.topic==='restore').length,2)
  assert.equal(state().forecast,undefined)
})

test('Nút TEST tạo lại mẫu 60 phút và chỉ nhận kết quả mới nhất',()=>{
  let random=0
  const {run,state}=harness(()=>random)
  const button=nodeById('garage_test_forecast')
  const currentMinute={at:now,temp:26}
  const replaced={at:now-2*minute,temp:40}
  run('garage_collect',{restoreRows:[currentMinute,replaced]})
  assert.equal(state().forecast,undefined)
  assert.equal(button.once,false)
  assert.deepEqual(button.wires,[['garage_collect']])

  const [first]=run('garage_collect',{topic:button.topic})
  random=0.999
  const [second]=run('garage_collect',{topic:button.topic})
  assert.equal(first.payload.history.length,12)
  assert.equal(second.payload.history.length,12)
  assert.ok(first.payload.history.at(-1)<first.payload.history[0])
  assert.ok(second.payload.history.at(-1)>second.payload.history[0])
  const samples=state().history.slice(0,-1)
  assert.deepEqual(samples.map(row=>row.at),Array.from({length:60},(_,i)=>now-(59-i)*minute-1))
  assert.ok(samples.every(row=>row.temp>=32.3&&row.temp<=36.4))
  assert.deepEqual(state().history.at(-1),currentMinute)
  assert.deepEqual(second.payload.history,samples.filter((_,i)=>i===0||(i>=3&&i<=53&&(i-3)%5===0)).map(row=>row.temp))

  const payload={predictions:[32,32,32,33,33,33]}
  run('garage_result',{...first,statusCode:200,payload})
  assert.equal(state().forecast,undefined)
  run('garage_result',{...second,statusCode:200,payload})
  assert.deepEqual(state().forecast,{at:origin,values:payload.predictions,sample:true})
})
