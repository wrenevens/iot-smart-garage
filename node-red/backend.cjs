// Runs in the Node-RED process. Credentials and recipient addresses stay here.
const nodemailer = require('nodemailer')
const { overheatThresholdC: threshold } = require('./garage-config.cjs')

function createBackend(
  config = process.env,
  request = fetch,
  createTransport = nodemailer.createTransport,
) {
  const root = (config.SUPABASE_URL || '').replace(/\/+$/, '')
  const key = config.SUPABASE_SECRET_KEY

  async function api(path, row) {
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(root) || !key)
      throw Error('Thiếu cấu hình Supabase')
    const headers = { apikey: key }
    const options = {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    }
    if (row) {
      headers['Content-Type'] = 'application/json'
      headers.Prefer = 'return=representation'
      options.method = 'POST'
      options.body = JSON.stringify(row)
    }
    const response = await request(root + path, options)
    if (!response.ok) throw Error('Supabase ' + response.status)
    return response.json()
  }

  async function insert(table, row) {
    const result = await api('/rest/v1/' + table, row)
    if (result[0]?.id == null) throw Error('Thiếu ID bản ghi')
    return result[0].id
  }

  function stamp(sent) {
    return {
      status: sent ? 'sent' : 'failed',
      sent_at: sent ? new Date().toISOString() : null,
    }
  }

  // Preserve arrival order even if HTTP calls overlap or fail.
  let pending = Promise.resolve()
  function save({ temp, hum, at }) {
    pending = pending
      .then(() =>
        insert('env_logs', {
          temp,
          hum,
          created_at: new Date(at).toISOString(),
        }),
      )
      .catch(() => null)
    return pending
  }

  async function summarizeRecentDay(now = Date.now()) {
    const start = now - 24 * 3600000
    const params = new URLSearchParams({
      select: 'created_at,temp',
      order: 'created_at.asc,id.asc',
      limit: '1000',
    })
    params.append('created_at', 'gte.' + new Date(start).toISOString())
    params.append('created_at', 'lte.' + new Date(now).toISOString())
    let count = 0
    let sum = 0
    let min = Infinity
    let max = -Infinity
    let hot = 0
    let first = null
    let last = null
    const hourly = new Map()
    for (let page = 0; page < 10; page++) {
      params.set('offset', String(page * 1000))
      const rows = await api('/rest/v1/env_logs?' + params)
      if (!Array.isArray(rows)) throw Error('Dữ liệu lịch sử không hợp lệ')
      for (const row of rows) {
        const at = Date.parse(row.created_at)
        if (
          !Number.isFinite(row.temp) ||
          !Number.isFinite(at) ||
          at < start ||
          at > now
        )
          throw Error('Số đo lịch sử không hợp lệ')
        if (first === null) first = at
        last = at
        count++
        sum += row.temp
        min = Math.min(min, row.temp)
        max = Math.max(max, row.temp)
        if (row.temp > threshold) hot++
        const hour = Math.floor(at / 3600000) * 3600000
        const bin = hourly.get(hour) || {
          count: 0,
          sum: 0,
          min: Infinity,
          max: -Infinity,
        }
        bin.count++
        bin.sum += row.temp
        bin.min = Math.min(bin.min, row.temp)
        bin.max = Math.max(bin.max, row.temp)
        hourly.set(hour, bin)
      }
      if (rows.length < 1000)
        return count
          ? {
              status: 'available',
              hours: 24,
              count,
              periodStart: new Date(start).toISOString(),
              periodEnd: new Date(now).toISOString(),
              from: new Date(first).toISOString(),
              to: new Date(last).toISOString(),
              minTemp: min,
              maxTemp: max,
              meanTemp: +(sum / count).toFixed(2),
              hotCount: hot,
              hourly: [...hourly].map(([at, bin]) => ({
                at: new Date(at).toISOString(),
                count: bin.count,
                minTemp: bin.min,
                maxTemp: bin.max,
                meanTemp: +(bin.sum / bin.count).toFixed(2),
              })),
            }
          : {
              status: 'missing',
              hours: 24,
              count: 0,
              periodStart: new Date(start).toISOString(),
              periodEnd: new Date(now).toISOString(),
            }
    }
    throw Error('Quá nhiều số đo trong 24 giờ')
  }

  async function notify(temp) {
    const topic = config.NTFY_TOPIC || ''
    let sent = false
    if (/^[a-zA-Z0-9_-]{8,64}$/.test(topic)) {
      try {
        const response = await request('https://ntfy.sh/' + topic, {
          method: 'POST',
          headers: { Priority: 'urgent', Title: 'Canh bao nhiet do ham xe' },
          body:
            'Hầm xe ' +
            temp.toFixed(1) +
            ' °C, vượt ngưỡng ' +
            threshold +
            ' °C.',
          redirect: 'error',
          signal: AbortSignal.timeout(6000),
        })
        sent = response.ok
        await response.body?.cancel()
      } catch {
        /* A later hot sample can retry. */
      }
    }
    const text = sent
      ? 'Hầm xe vượt ' + threshold + ' °C'
      : 'Chưa gửi được ntfy'
    return { temp, sent, text }
  }

  async function logAlert(logId, { sent, text }) {
    await insert('alert_logs', {
      env_log_id: logId,
      threshold_c: threshold,
      message: text,
      ...stamp(sent),
    })
  }

  async function recipients() {
    const emails = new Set()
    for (let page = 1; ; page++) {
      const { users } = await api(
        '/auth/v1/admin/users?page=' + page + '&per_page=100',
      )
      for (const u of users) {
        if (u.app_metadata?.garage_role === 'demo') continue
        const address = u.email?.trim().toLowerCase()
        if (
          address &&
          /^[^\s,;<>@]+@[^\s,;<>@]+$/.test(address) &&
          u.email_confirmed_at &&
          !u.deleted_at &&
          (!u.banned_until || Date.parse(u.banned_until) <= Date.now())
        )
          emails.add(address)
      }
      if (users.length < 100) return [...emails].sort()
    }
  }

  async function summarize(at) {
    const local = new Date(at + 7 * 3600000).toISOString()
    const start = local.slice(0, 10) + 'T00:00:00+07:00'
    const end = new Date(at).toISOString()
    const day = local.slice(0, 10).split('-').reverse().join('/')
    const subject =
      'Bãi xe · Báo cáo ' + day + ' đến ' + local.slice(11, 16) + ' (UTC+7)'
    const params = new URLSearchParams({
      select: 'temp,hum',
      order: 'created_at.asc,id.asc',
      limit: 500,
    })
    params.append('created_at', 'gte.' + start)
    params.append('created_at', 'lt.' + end)
    let n = 0,
      total = 0,
      humidity = 0,
      min = Infinity,
      max = -Infinity,
      hot = 0
    for (;;) {
      params.set('offset', n)
      const rows = await api('/rest/v1/env_logs?' + params)
      if (!Array.isArray(rows)) throw Error('Dữ liệu không hợp lệ')
      if (!rows.length) break
      for (const row of rows) {
        const temp = Number(row.temp),
          hum = Number(row.hum)
        if (!Number.isFinite(temp) || !Number.isFinite(hum))
          throw Error('Số đo không hợp lệ')
        min = Math.min(min, temp)
        max = Math.max(max, temp)
        total += temp
        humidity += hum
        if (temp > threshold) hot++
        n++
      }
    }
    const parts = n
      ? [
          n + ' mẫu',
          'Thấp nhất ' + min.toFixed(1) + ' °C',
          'Cao nhất ' + max.toFixed(1) + ' °C',
          'Trung bình ' + (total / n).toFixed(1) + ' °C',
          'Độ ẩm TB ' + (humidity / n).toFixed(1) + '%',
          hot + ' mẫu vượt ' + threshold + ' °C',
        ]
      : ['Chưa có số đo trong ngày.']
    return { start, end, day, subject, parts }
  }

  async function mail({ start, end, day, subject, parts }) {
    const user = config.GMAIL_USER,
      pass = config.GMAIL_APP_PASSWORD?.replace(/ /g, '')
    if (!user || !pass)
      return { sent: false, day, text: 'Thiếu cấu hình Gmail' }
    const addresses = await recipients()
    if (!addresses.length)
      return { sent: false, day, text: 'Chưa có email xác nhận' }
    const report = await insert('daily_reports', {
      period_start: start,
      period_end: end,
    })
    const smtp = createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user, pass },
      connectionTimeout: 12000,
      greetingTimeout: 12000,
      socketTimeout: 12000,
    })
    const summary = parts.join(' · ')
    const html =
      '<h2>' +
      subject +
      '</h2><table border="1" cellpadding="8">' +
      parts.map((part) => '<tr><td>' + part + '</td></tr>').join('') +
      '</table>'
    let count = 0,
      log_error = false
    for (const address of addresses) {
      let sent = false
      try {
        const result = await smtp.sendMail({
          from: user,
          to: address,
          subject,
          text: summary,
          html,
        })
        sent = result.accepted.length > 0
        if (sent) count++
      } catch {
        /* Record the failure and continue with the next recipient. */
      }
      try {
        await insert('email_logs', {
          report_id: report,
          recipient_email: address,
          subject,
          ...stamp(sent),
        })
      } catch {
        log_error = true
      }
    }
    return {
      sent: count === addresses.length,
      day,
      log_error,
      text: 'Gửi ' + count + '/' + addresses.length + ' · ' + summary,
    }
  }

  return {
    threshold,
    save,
    summarizeRecentDay,
    notify,
    logAlert,
    summarize,
    mail,
  }
}

module.exports = { createBackend }
