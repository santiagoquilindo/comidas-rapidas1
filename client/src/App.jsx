import React, { useEffect, useMemo, useState } from 'react'
import { io } from 'socket.io-client'
import { ChefHat, Salad, ShoppingCart, CheckCircle2, Timer, Utensils, QrCode, BarChart3, Printer } from 'lucide-react'
import QRCode from 'qrcode'

const socket = io('/', { transports: ['websocket'] })

const StatusBadge = ({ status }) => {
  const map = {
    pending: 'bg-yellow-100 text-yellow-800',
    in_progress: 'bg-blue-100 text-blue-800',
    ready: 'bg-green-100 text-green-800',
    served: 'bg-gray-200 text-gray-700',
    cancelled: 'bg-red-100 text-red-800'
  }
  const label = { pending: 'Pendiente', in_progress: 'En curso', ready: 'Listo', served: 'Servido', cancelled: 'Cancelado' }[status]
  return <span className={`px-2 py-0.5 rounded-full text-xs ${map[status]}`}>{label}</span>
}

function useFetch(url) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  useEffect(() => {
    let cancel = false
    setLoading(true)
    fetch(url).then(r => r.json()).then(d => { if (!cancel) { setData(d); setLoading(false) }})
      .catch(e => { if (!cancel) { setError(e); setLoading(false) }})
    return () => { cancel = true }
  }, [url])
  return { data, loading, error, setData }
}

function receiptHTML(order, business={}){
  const date = new Date(order.createdAt).toLocaleString()
  const header = `
    <div style="text-align:center">
      <div style="font-weight:bold">${business.name||'COMIDAS RÁPIDAS'}</div>
      ${business.nit?`<div>NIT: ${business.nit}</div>`:''}
      ${business.addr?`<div>${business.addr}</div>`:''}
      <div>Ticket #${order.number}</div>
      <div>${date}</div>
      <div>Mesa: ${order.table}</div>
    </div>
  `
  const lines = order.items.map(i=>`
    <tr>
      <td>${i.qty}× ${i.name}</td>
      <td style="text-align:right">$ ${(i.qty && order._unitPrice? (order._unitPrice) : 0).toLocaleString('es-CO')}</td>
    </tr>
  `).join('')
  const items = order.items.map(i=>{
    const opts = Object.entries(i.options||{}).map(([k,v])=>`${k}: ${v}`).join(', ')
    const adds = Object.entries(i.addons||{}).filter(([k,v])=>v).map(([k])=>k).join(', ')
    return `<div style="font-size:12px;">${opts?`(${opts})`:''} ${adds?`[${adds}]`:''}</div>`
  }).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><title>Ticket ${order.number}</title>
  <style>
    body{ font-family: system-ui, sans-serif; font-size:14px; }
    .ticket{ width:72mm; margin:0 auto; }
    table{ width:100%; border-collapse:collapse }
    td{ padding:2px 0 }
    .tot{ border-top:1px solid #000; margin-top:4px; padding-top:4px; font-weight:bold }
    @media print { .no-print{ display:none } }
  </style></head>
  <body>
    <div class="ticket">
      ${header}
      <div style="margin-top:6px;border-top:1px solid #000;"></div>
      ${items}
      <table>${lines}</table>
      <div class="tot">Total: $ ${order.total.toLocaleString('es-CO')}</div>
      ${order.notes?`<div style="margin-top:6px;font-style:italic">Nota: ${order.notes}</div>`:''}
      <div style="text-align:center;margin-top:10px">¡Gracias!</div>
    </div>
    <script>window.print(); setTimeout(()=>window.close(), 300);</script>
  </body></html>`
}

function openPrint(order){
  const w = window.open('', 'PRINT', 'height=600,width=400')
  w.document.write(receiptHTML(order))
  w.document.close()
}

function LineOptions({ meta, value, onChange }) {
  const setVariant = (id, val) => onChange({ ...value, options: { ...(value.options||{}), [id]: val } })
  const toggleAddon = (id) => onChange({ ...value, addons: { ...(value.addons||{}), [id]: !value.addons?.[id] } })
  return (
    <div className="mt-2 p-3 rounded-xl bg-slate-50 border text-xs space-y-3">
      {meta.variants?.map(v => (
        <div key={v.id} className="flex items-center gap-2">
          <span className="min-w-28">{v.label}</span>
          <select className="border rounded px-2 py-1" value={value.options?.[v.id]||''} onChange={e=>setVariant(v.id, e.target.value)}>
            <option value="" disabled>Selecciona…</option>
            {v.choices.map(c => <option key={c.value} value={c.value}>{c.label} {c.priceDelta?`(+ $${c.priceDelta.toLocaleString('es-CO')})`:''}</option>)}
          </select>
        </div>
      ))}
      {meta.addons?.length>0 && (
        <div className="flex flex-wrap gap-3">
          {meta.addons.map(a => (
            <label key={a.id} className="inline-flex items-center gap-1">
              <input type="checkbox" checked={!!value.addons?.[a.id]} onChange={()=>toggleAddon(a.id)} />
              {a.label}{a.priceDelta?` (+ $${a.priceDelta.toLocaleString('es-CO')})`:''}
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

function WaiterPad({ menu, onCreate }) {
  const [table, setTable] = useState(new URLSearchParams(location.search).get('mesa') || '1')
  const [notes, setNotes] = useState('')
  const [cart, setCart] = useState([])
  const [expanded, setExpanded] = useState(null)
  const [lastOrder, setLastOrder] = useState(null)

  const metaById = useMemo(()=>Object.fromEntries(menu.map(m=>[m.id,m])),[menu])
  const images = { m1:'/img/hamburguesa.jpg', m2:'/img/perro.jpg', m3:'/img/salchipapa.jpg', m4:'/img/arepa.jpg', m5:'/img/gaseosa.jpg' }

  const addItem = (m) => { setCart(prev => [...prev, { id: m.id, name: m.name, price: m.price, qty: 1, options: {}, addons: {} }]) }
  const decItem = (idx) => setCart(prev => prev.map((i, k) => k===idx ? { ...i, qty: i.qty - 1 } : i).filter(i => i.qty > 0))
  const incItem = (idx) => setCart(prev => prev.map((i, k) => k===idx ? { ...i, qty: i.qty + 1 } : i))
  const changeItem = (idx, val) => setCart(prev => prev.map((i,k)=>k===idx?val:i))
  const removeItem = (idx) => setCart(prev => prev.filter((_,k)=>k!==idx))
  const clearCart = () => setCart([])

  const linePrice = (it) => {
    const meta = metaById[it.id]
    let base = meta?.price || it.price || 0
    meta?.variants?.forEach(v => {
      const c = v.choices?.find(x => x.value === it.options?.[v.id])
      if (c) base += c.priceDelta || 0
    })
    meta?.addons?.forEach(a => { if (it.addons?.[a.id]) base += a.priceDelta || 0 })
    return base * (it.qty||1)
  }
  const total = useMemo(() => cart.reduce((s, i) => s + linePrice(i), 0), [cart])

  const submit = async () => {
    if (cart.length === 0) return alert('Agrega productos al pedido')
    for (const it of cart) {
      const meta = metaById[it.id]
      for (const v of meta.variants || []) {
        if (v.required && !it.options?.[v.id]) return alert(`Selecciona "${v.label}" para ${meta.name}`)
      }
    }
    const res = await fetch('/api/orders', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ table, items: cart, notes }) })
    if (!res.ok) return alert('Error creando el pedido')
    const order = await res.json()
    setLastOrder(order)
    onCreate?.(order); clearCart(); setNotes('')
  }

  const makeQR = async () => {
    const url = `${location.origin}/?mesa=${encodeURIComponent(table)}`
    const dataURL = await QRCode.toDataURL(url)
    const w = window.open()
    w.document.write(`<img src="${dataURL}" alt="QR mesa ${table}" />`)
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      {/* Menu */}
      <div className="lg:col-span-2 space-y-4">
        <div className="flex items-center gap-2">
          <Utensils className="w-5 h-5 text-orange-600" />
          <h2 className="text-lg font-semibold">Menú</h2>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
          {menu.map(m => (
            <button key={m.id} onClick={()=>addItem(m)} className="rounded-2xl border overflow-hidden bg-white shadow hover:shadow-md transition text-left">
              <div className="aspect-[4/3] overflow-hidden"><img src={`/img/${m.id==='m1'?'hamburguesa':m.id==='m2'?'perro':m.id==='m3'?'salchipapa':m.id==='m4'?'arepa':'gaseosa'}.jpg`} alt={m.name} className="w-full h-full object-cover"/></div>
              <div className="p-3">
                <div className="font-semibold">{m.name}</div>
                <div className="text-sm text-slate-600">$ {m.price.toLocaleString('es-CO')}</div>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Cart */}
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <ShoppingCart className="w-5 h-5 text-pink-600"/> 
          <h2 className="text-lg font-semibold">Pedido</h2>
        </div>
        <div className="rounded-2xl border p-3 space-y-2 max-h-[540px] overflow-auto bg-white shadow">
          <div className="flex items-center gap-2 mb-2">
            <span className="text-sm">Mesa</span>
            <input className="ml-2 border rounded px-2 py-1 w-20" value={table} onChange={e => setTable(e.target.value)} />
            <button className="ml-auto px-2 py-1 rounded-2xl border flex items-center gap-1" onClick={makeQR}><QrCode className="w-4 h-4"/>QR</button>
          </div>
          {cart.length === 0 && <div className="text-sm opacity-60">Carrito vacío</div>}
          {cart.map((i, idx) => (
            <div key={idx} className="rounded-xl border p-3 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium">{i.name}</div>
                  <div className="text-xs text-slate-600">$ {linePrice(i).toLocaleString('es-CO')} · {i.qty}u</div>
                </div>
                <div className="flex items-center gap-2">
                  <button className="px-2 py-1 rounded border" onClick={() => decItem(idx)}>-</button>
                  <span>{i.qty}</span>
                  <button className="px-2 py-1 rounded border" onClick={() => incItem(idx)}>+</button>
                  <button className="px-2 py-1 rounded border" onClick={() => setExpanded(expanded===idx?null:idx)}>{expanded===idx?'Opciones ▲':'Opciones ▼'}</button>
                  <button className="px-2 py-1 rounded border" onClick={() => removeItem(idx)}>Quitar</button>
                </div>
              </div>
              {expanded===idx && (
                <LineOptions meta={metaById[i.id]} value={i} onChange={(val)=>changeItem(idx, val)} />
              )}
            </div>
          ))}
        </div>
        <textarea className="w-full border rounded-2xl p-3" rows={3} placeholder="Notas (sin salsa, poco picante, etc.)" value={notes} onChange={e => setNotes(e.target.value)} />
        <div className="flex items-center justify-between">
          <div className="text-lg font-semibold">Total: $ {total.toLocaleString('es-CO')}</div>
          <div className="flex gap-2">
            <button className="px-3 py-2 rounded-2xl border" onClick={clearCart}>Limpiar</button>
            <button className="px-3 py-2 rounded-2xl text-white bg-gradient-to-r from-orange-600 to-pink-600" onClick={submit}>Enviar</button>
          </div>
        </div>
        {lastOrder && (
          <button onClick={()=>openPrint(lastOrder)} className="w-full px-3 py-2 rounded-2xl border flex items-center justify-center gap-2"><Printer className="w-4 h-4"/> Imprimir recibo último pedido</button>
        )}
      </div>
    </div>
  )
}

function KitchenBoard({ orders, onUpdate }) {
  const change = async (id, status) => {
    const res = await fetch(`/api/orders/${id}/status`, { method:'PATCH', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ status }) })
    if (!res.ok) return alert('Error actualizando estado')
    const upd = await res.json()
    onUpdate?.(upd)
  }
  const group = useMemo(() => ({
    pending: orders.filter(o => o.status === 'pending'),
    in_progress: orders.filter(o => o.status === 'in_progress'),
    ready: orders.filter(o => o.status === 'ready')
  }), [orders])

  const Col = ({ title, tint, icon, items, actions }) => (
    <div className="rounded-2xl border p-3 space-y-3 min-h-40 bg-white shadow">
      <div className={`flex items-center gap-2 font-semibold text-sm px-2 py-1 rounded ${tint}`}>
        {icon}{title}
      </div>
      {items.length === 0 && <div className="text-sm opacity-50">Vacío</div>}
      {items.map(o => (
        <div key={o.id} className="rounded-xl border p-3">
          <div className="flex items-center justify-between">
            <div className="font-medium">Mesa {o.table} · <span className="opacity-70">#{o.number}</span></div>
            <StatusBadge status={o.status} />
          </div>
          <ul className="mt-2 list-disc list-inside text-sm opacity-80">
            {o.items.map((i, idx) => {
              const opt = Object.entries(i.options||{}).map(([k,v])=>`${k}: ${v}`).join(', ')
              const adds = Object.entries(i.addons||{}).filter(([k,v])=>v).map(([k])=>k).join(', ')
              return <li key={idx}>{i.qty}× {i.name}{opt?` · (${opt})`:''}{adds?` · [${adds}]`:''}</li>
            })}
          </ul>
          <div className="mt-3 flex items-center justify-between">
            <div className="text-sm font-semibold">$ {o.total.toLocaleString('es-CO')}</div>
            <div className="flex gap-2">
              {actions(o).map(({ label, onClick, kind }, i) => (
                <button key={i} onClick={onClick} className={`px-2 py-1 rounded-2xl border text-xs ${kind==='primary' ? 'text-white bg-gradient-to-r from-orange-600 to-pink-600' : ''}`}>{label}</button>
              ))}
              <button onClick={()=>openPrint(o)} className="px-2 py-1 rounded-2xl border text-xs flex items-center gap-1"><Printer className="w-3 h-3"/> Recibo</button>
            </div>
          </div>
        </div>
      ))}
    </div>
  )

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <Col title="Pendientes" tint="bg-yellow-50 text-yellow-800" icon={<Timer className="w-4 h-4"/>} items={group.pending} actions={(o)=>([
        { label:'Iniciar', kind:'primary', onClick:()=>change(o.id,'in_progress') },
        { label:'Cancelar', onClick:()=>change(o.id,'cancelled') }
      ])} />
      <Col title="En curso" tint="bg-blue-50 text-blue-800" icon={<Salad className="w-4 h-4"/>} items={group.in_progress} actions={(o)=>([
        { label:'Listo', kind:'primary', onClick:()=>change(o.id,'ready') },
        { label:'Cancelar', onClick:()=>change(o.id,'cancelled') }
      ])} />
      <Col title="Listos" tint="bg-green-50 text-green-800" icon={<CheckCircle2 className="w-4 h-4"/>} items={group.ready} actions={(o)=>([
        { label:'Servido', kind:'primary', onClick:()=>change(o.id,'served') }
      ])} />
    </div>
  )
}

function AdminPanel() {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [stats, setStats] = useState(null)
  const [tab, setTab] = useState('resumen') // resumen | ventas | productos

  const fetchStats = async () => {
    const params = new URLSearchParams()
    if (from) params.set('from', new Date(from).getTime())
    if (to) params.set('to', new Date(to).getTime()+86400000-1)
    const r = await fetch('/api/stats/summary?'+params.toString())
    const j = await r.json(); setStats(j)
  }
  useEffect(()=>{ fetchStats() }, [])

  // fetch orders for list
  const ordersQ = useFetch('/api/orders')

  const servedOrders = useMemo(()=>{
    if (!ordersQ.data) return []
    const fromTs = from ? new Date(from).getTime() : null
    const toTs = to ? new Date(to).getTime()+86400000-1 : null
    return ordersQ.data.filter(o => o.status==='served' && (!fromTs || o.createdAt>=fromTs) && (!toTs || o.createdAt<=toTs))
  }, [ordersQ.data, from, to])

  return (
    <div className="space-y-4">
      <div className="flex items-end gap-3">
        <div>
          <label className="text-xs block">Desde</label>
          <input type="date" className="border rounded px-2 py-1" value={from} onChange={e=>setFrom(e.target.value)} />
        </div>
        <div>
          <label className="text-xs block">Hasta</label>
          <input type="date" className="border rounded px-2 py-1" value={to} onChange={e=>setTo(e.target.value)} />
        </div>
        <button onClick={fetchStats} className="px-3 py-2 rounded-2xl text-white bg-gradient-to-r from-orange-600 to-pink-600">Aplicar</button>
        <div className="ml-auto inline-flex rounded-2xl p-1 bg-slate-100">
          {['resumen','ventas','productos'].map(k=> (
            <button key={k} onClick={()=>setTab(k)} className={`px-3 py-1 rounded-xl text-sm ${tab===k?'bg-white shadow':''}`}>{k[0].toUpperCase()+k.slice(1)}</button>
          ))}
        </div>
      </div>

      {!stats ? <div className="opacity-60">Cargando…</div> : tab==='resumen' ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-2xl border p-3 bg-white shadow">
              <div className="text-xs opacity-60">Pedidos</div>
              <div className="text-2xl font-bold">{stats.totalOrders}</div>
              <div className="text-[11px] opacity-60 mt-1">Consejo: marca como <b>Servido</b> para que cuenten en ingresos.</div>
            </div>
            <div className="rounded-2xl border p-3 bg-white shadow">
              <div className="text-xs opacity-60">Artículos vendidos</div>
              <div className="text-2xl font-bold">{stats.itemsSold}</div>
            </div>
            <div className="rounded-2xl border p-3 bg-white shadow">
              <div className="text-xs opacity-60">Ingresos (Servidos)</div>
              <div className="text-2xl font-bold">$ {stats.revenueServed.toLocaleString('es-CO')}</div>
            </div>
            <div className="rounded-2xl border p-3 bg-white shadow">
              <div className="text-xs opacity-60">Ticket promedio</div>
              <div className="text-2xl font-bold">$ {stats.avgTicket.toLocaleString('es-CO')}</div>
            </div>
          </div>

          <div className="rounded-2xl border p-3 bg-white shadow">
            <div className="font-semibold text-sm mb-2">Por estado</div>
            <div className="flex gap-3 flex-wrap text-sm">
              {Object.entries(stats.byStatus||{}).map(([k,v])=>(
                <span key={k} className="px-2 py-1 rounded border bg-slate-50">{k}: <b>{v}</b></span>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border p-3 overflow-auto bg-white shadow">
            <div className="font-semibold text-sm mb-2">Por día</div>
            <table className="w-full text-sm">
              <thead className="text-left opacity-70">
                <tr><th className="py-1">Fecha</th><th>Pedidos</th><th>Ingresos (Servidos)</th></tr>
              </thead>
              <tbody>
                {Object.entries(stats.byDay||{}).sort().map(([day, v])=>(
                  <tr key={day} className="border-t">
                    <td className="py-1">{day}</td>
                    <td>{v.orders}</td>
                    <td>$ {v.revenue.toLocaleString('es-CO')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : tab==='ventas' ? (
        <div className="rounded-2xl border p-3 overflow-auto bg-white shadow">
          <div className="font-semibold text-sm mb-2">Ventas (solo Servidos)</div>
          <table className="w-full text-sm">
            <thead className="text-left opacity-70">
              <tr><th>Fecha</th><th>#</th><th>Mesa</th><th>Total</th></tr>
            </thead>
            <tbody>
              {servedOrders.map(o=>(
                <tr key={o.id} className="border-t">
                  <td className="py-1">{new Date(o.createdAt).toLocaleString()}</td>
                  <td>#{o.number}</td>
                  <td>{o.table}</td>
                  <td>$ {o.total.toLocaleString('es-CO')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-2xl border p-3 overflow-auto bg-white shadow">
          <div className="font-semibold text-sm mb-2">Productos más vendidos</div>
          <table className="w-full text-sm">
            <thead className="text-left opacity-70">
              <tr><th>Producto</th><th>Cant.</th><th>Ingresos</th></tr>
            </thead>
            <tbody>
              {(stats.topProducts||[]).map((p,idx)=>(
                <tr key={idx} className="border-t">
                  <td className="py-1">{p.name}</td>
                  <td>{p.qty}</td>
                  <td>$ {Math.round(p.revenue).toLocaleString('es-CO')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default function App() {
  const menuQ = useFetch('/api/menu')
  const ordersQ = useFetch('/api/orders')
  const [tab, setTab] = useState('waiter')

  useEffect(() => {
    socket.on('order:new', (order) => {
      ordersQ.setData(prev => prev ? [order, ...prev] : [order])
      if (tab !== 'kitchen') return
      try { navigator.vibrate?.(50) } catch {}
    })
    socket.on('order:update', (updated) => {
      ordersQ.setData(prev => prev ? prev.map(o => o.id === updated.id ? updated : o) : [updated])
    })
    return () => { socket.off('order:new'); socket.off('order:update') }
  }, [tab])

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      <header className="flex items-center justify-between no-print">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-600 to-pink-600 grid place-items-center shadow">
            <ChefHat className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight">Comandas — Comidas Rápidas</h1>
            <p className="text-sm text-slate-500 -mt-1">Rápido y claro</p>
          </div>
        </div>
        <div className="inline-flex rounded-2xl p-1 bg-slate-100">
          {['waiter','kitchen','admin'].map(key => (
            <button
              key={key}
              onClick={()=>setTab(key)}
              className={`px-4 py-2 rounded-xl text-sm transition ${tab===key ? 'bg-white shadow text-slate-900' : 'text-slate-600 hover:text-slate-900'}`}
            >
              {key==='waiter'?'Mesero':key==='kitchen'?'Cocina':'Admin'}
            </button>
          ))}
        </div>
      </header>

      {menuQ.loading || ordersQ.loading ? (
        <div className="opacity-60">Cargando…</div>
      ) : tab === 'waiter' ? (
        <WaiterPad menu={menuQ.data} onCreate={(o)=> ordersQ.setData(prev => [o, ...prev]) } />
      ) : tab === 'kitchen' ? (
        <KitchenBoard orders={ordersQ.data} onUpdate={(u)=> ordersQ.setData(prev => prev.map(o => o.id===u.id?u:o))} />
      ) : (
        <AdminPanel />
      )}

      <footer className="text-center text-xs opacity-60 pt-6">v2.4 · Recibos & Ventas · React + Socket.IO</footer>
    </div>
  )
}