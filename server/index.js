import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import { createServer } from 'http'
import { Server as SocketIOServer } from 'socket.io'
import { initDB, listMenu, listOrders, createOrder, updateOrderStatus, getSummary } from './ordersStore.js'

await initDB()

const app = express()
app.use(cors())
app.use(express.json())

app.get('/api/menu', (req, res) => res.json(listMenu()))
app.get('/api/orders', (req, res) => res.json(listOrders()))
app.get('/api/stats/summary', (req, res) => {
  const from = req.query.from ? Number(req.query.from) : null
  const to = req.query.to ? Number(req.query.to) : null
  const s = getSummary({ from, to })
  res.json(s)
})

app.post('/api/orders', async (req, res) => {
  const { table, items, notes } = req.body || {}
  if (!table || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Faltan datos del pedido' })
  }
  const order = await createOrder({ table, items, notes })
  io.emit('order:new', order)
  res.status(201).json(order)
})

app.patch('/api/orders/:id/status', async (req, res) => {
  const { id } = req.params
  const { status } = req.body || {}
  const valid = ['pending', 'in_progress', 'ready', 'served', 'cancelled']
  if (!valid.includes(status)) return res.status(400).json({ error: 'Estado inválido' })
  const updated = await updateOrderStatus(id, status)
  if (!updated) return res.status(404).json({ error: 'Pedido no encontrado' })
  io.emit('order:update', updated)
  res.json(updated)
})

const httpServer = createServer(app)
const io = new SocketIOServer(httpServer, { cors: { origin: '*' } })

io.on('connection', socket => {
  console.log('🔌 Cliente conectado', socket.id)
  socket.on('disconnect', () => console.log('❌ Cliente desconectado', socket.id))
})

const PORT = process.env.PORT || 4000
httpServer.listen(PORT, () => console.log(`🚀 API y Socket.IO en http://localhost:${PORT}`))