import { Low } from 'lowdb'
import { JSONFile } from 'lowdb/node'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const dbFile = path.join(__dirname, 'data.json')
const adapter = new JSONFile(dbFile)
const db = new Low(adapter, { menu: [], orders: [], seq: 1 })

export async function initDB() {
  await db.read()
  db.data ||= { menu: [], orders: [], seq: 1 }
  if (!db.data.menu || db.data.menu.length === 0) {
    db.data.menu = [
      {
        id: 'm1',
        name: 'Hamburguesa',
        price: 14000,
        variants: [
          {
            id: 'tipo',
            label: 'Tipo de carne',
            type: 'select',
            required: true,
            choices: [
              { value: 'res', label: 'Res', priceDelta: 0 },
              { value: 'pollo', label: 'Pollo', priceDelta: 0 },
              { value: 'doble_carne', label: 'Doble carne', priceDelta: 3000 }
            ]
          }
        ],
        addons: [
          { id: 'salsa_ajo', label: 'Salsa de ajo', priceDelta: 0 },
          { id: 'queso_extra', label: 'Queso extra', priceDelta: 2000 },
          { id: 'tocineta', label: 'Tocineta', priceDelta: 3000 }
        ]
      },
      { id: 'm2', name: 'Perro Caliente', price: 10000, variants: [], addons: [
        { id: 'salsa_ajo', label: 'Salsa de ajo', priceDelta: 0 },
        { id: 'queso_mozzarella', label: 'Queso mozzarella', priceDelta: 1500 }
      ] },
      { id: 'm3', name: 'Salchipapas', price: 12000, variants: [], addons: [
        { id: 'salsa_ajo', label: 'Salsa de ajo', priceDelta: 0 },
        { id: 'salchicha_extra', label: 'Salchicha extra', priceDelta: 2500 }
      ] },
      { id: 'm4', name: 'Arepa con Queso', price: 8000, variants: [], addons: [] },
      { id: 'm5', name: 'Gaseosa 400ml', price: 4000, variants: [], addons: [] }
    ]
  }
  await db.write()
}

function findMenuItem(id) { return db.data.menu.find(m => m.id === id) }

function priceForItem(item) {
  const meta = findMenuItem(item.id)
  if (!meta) return 0
  let base = meta.price
  if (item.options && meta.variants) {
    for (const v of meta.variants) {
      const selected = item.options[v.id]
      const choice = v.choices?.find(c => c.value === selected)
      if (choice) base += choice.priceDelta || 0
    }
  }
  if (item.addons && meta.addons) {
    for (const a of meta.addons) {
      if (item.addons[a.id]) base += a.priceDelta || 0
    }
  }
  return base * (item.qty || 1)
}

export function listMenu() { return db.data.menu }
export function listOrders() { return [...db.data.orders].sort((a,b)=> b.createdAt - a.createdAt) }

export async function createOrder({ table, items, notes }) {
  const id = crypto.randomUUID()
  const number = db.data.seq++
  const normalized = items.map(it => ({
    id: it.id,
    name: findMenuItem(it.id)?.name || it.name,
    qty: it.qty || 1,
    options: it.options || {},
    addons: it.addons || {}
  }))
  const lineTotals = normalized.map(it => priceForItem(it))
  const total = lineTotals.reduce((s, n) => s + n, 0)
  const order = {
    id, number, table,
    items: normalized,
    notes: (notes||'').trim(),
    status: 'pending',
    total,
    createdAt: Date.now()
  }
  db.data.orders.push(order)
  await db.write()
  return order
}

export async function updateOrderStatus(id, status) {
  const idx = db.data.orders.findIndex(o => o.id === id)
  if (idx === -1) return null
  db.data.orders[idx].status = status
  await db.write()
  return db.data.orders[idx]
}

// ---- STATS ----
function dayKey(ts) {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth()+1).padStart(2,'0')
  const day = String(d.getDate()).padStart(2,'0')
  return `${y}-${m}-${day}`
}

function itemLabel(it){
  const opts = Object.entries(it.options||{}).map(([k,v])=>`${k}:${v}`).join('|')
  const adds = Object.entries(it.addons||{}).filter(([k,v])=>v).map(([k])=>k).sort().join('+')
  return `${it.name}${opts?` (${opts})`:''}${adds?` [${adds}]`:''}`
}

export function getSummary({ from=null, to=null }={}) {
  let orders = listOrders()
  if (from) orders = orders.filter(o => o.createdAt >= from)
  if (to) orders = orders.filter(o => o.createdAt <= to)

  const totalOrders = orders.length
  const itemsSold = orders.reduce((s,o)=> s + o.items.reduce((ss,i)=>ss+i.qty,0), 0)
  const byStatus = orders.reduce((acc,o)=>{ acc[o.status]=(acc[o.status]||0)+1; return acc }, {})
  const revenueServed = orders.filter(o=>o.status==='served').reduce((s,o)=>s+o.total,0)
  const avgTicket = totalOrders ? Math.round(orders.reduce((s,o)=>s+o.total,0)/totalOrders) : 0

  const byDay = {}
  const productMap = {}
  for (const o of orders) {
    const k = dayKey(o.createdAt)
    byDay[k] ||= { orders:0, revenue:0 }
    byDay[k].orders += 1
    if (o.status==='served') byDay[k].revenue += o.total
    for (const it of o.items) {
      const key = itemLabel(it)
      productMap[key] ||= { qty:0, revenue:0 }
      productMap[key].qty += it.qty
      // Revenue por producto aproximado: usar priceForItem/qty
      const unitMeta = { ...it, qty: 1 }
      const unitPrice = priceForItem(unitMeta)
      productMap[key].revenue += unitPrice * it.qty
    }
  }

  // topProducts ordenado por revenue desc
  const topProducts = Object.entries(productMap).map(([name, v]) => ({ name, qty: v.qty, revenue: v.revenue }))
    .sort((a,b)=> b.revenue - a.revenue)

  return { totalOrders, itemsSold, byStatus, revenueServed, avgTicket, byDay, topProducts }
}