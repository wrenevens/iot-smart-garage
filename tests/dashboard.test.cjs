const test = require('node:test')
const assert = require('node:assert/strict')
const {createDashboard} = require('../node-red/dashboard.cjs')
const flows = require('../node-red/flows.json')

test('Dashboard chỉ dùng widget gốc, định tuyến riêng cho từng kết nối',()=>{
  assert.equal(flows.some(n=>n.type==='ui-template'),false)
  const base=flows.find(n=>n.type==='ui-base')
  assert.ok(base.includeClientData)
  for(const n of flows.filter(n=>n.z==='garage_widgets' && n.type.startsWith('ui-')))
    assert.ok(base.acceptsClientConfig.includes(n.type))
})

test('Cách ly phiên, không truyền mật khẩu hay JWT, hủy phiên khi ngắt kết nối',async()=>{
  const events=[], calls=[]
  const token='fake.'+Buffer.from(JSON.stringify({exp:Date.now()/1000+100})).toString('base64url')+'.test'
  const handle=createDashboard(async(action,body,bearer)=>{
    calls.push(action)
    if(action==='login') return {token}
    assert.equal(bearer,token)
    if(action==='history')return {history:[]}
    return {accepted:true}
  })
  const run=(socketId,topic,payload)=>handle({_client:socketId?{socketId}:null,topic,payload},
    ()=>({online:true,env:{temp:32,hum:65,at:Date.now()}}),
    (key,msg)=>events.push({key,...msg}))
  await run('a','login',{email:'a@example.com',password:'private123'})
  await run('b','open')
  await run(null,'tick')
  assert.ok(events.some(e=>e._client.socketId==='a'&&e.payload===32))
  assert.ok(!events.some(e=>e._client.socketId==='b'&&e.payload===32))
  assert.ok(!JSON.stringify(events).includes(token))
  assert.ok(!JSON.stringify(events).includes('private123'))
  await run('a','on')
  await run('a',undefined,'lost')
  await run('a','off')
  assert.deepEqual(calls,['login','history','command'])
})
