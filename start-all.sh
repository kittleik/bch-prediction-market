#!/bin/bash
# Start all BCH Prediction Market services
# Usage: bash start-all.sh

cd "$(dirname "$0")"

echo "🔮 Starting BCH Prediction Market..."

# Check MongoDB
if ! mongosh --quiet --eval "db.runCommand({ping:1})" 2>/dev/null | grep -q ok; then
  echo "⚠️  MongoDB not running. Starting..."
  MONGO_DATA="/home/node/.openclaw/mongodb-data"
  mkdir -p "$MONGO_DATA"
  mongod --dbpath "$MONGO_DATA" --logpath /home/node/.openclaw/mongodb.log --logappend --port 27017 --bind_ip 127.0.0.1 --fork
fi

echo "✅ MongoDB running"

# Kill any existing instances
pkill -f "src/coordinator/server.ts" 2>/dev/null
pkill -f "start-orderbook.ts" 2>/dev/null
pkill -f "vite.*3001" 2>/dev/null
sleep 1

# Start coordinator
echo "🚀 Starting Coordinator (port 3002)..."
nohup npx tsx --env-file=.env src/coordinator/server.ts > /tmp/coordinator.log 2>&1 &
sleep 3

# Start orderbook
echo "📊 Starting Orderbook (port 3003)..."
nohup npx tsx --env-file=.env scripts/start-orderbook.ts 3003 > /tmp/orderbook.log 2>&1 &
sleep 3

# Start frontend
echo "🌐 Starting Frontend (port 3001)..."
nohup npx vite --host 0.0.0.0 --port 3001 > /tmp/frontend.log 2>&1 &
sleep 2

echo ""
echo "✅ All services running!"
echo "   Frontend:    http://localhost:3001"
echo "   Coordinator: http://localhost:3002"
echo "   Orderbook:   http://localhost:3003"
echo ""
echo "Logs:"
echo "   tail -f /tmp/coordinator.log"
echo "   tail -f /tmp/orderbook.log"
echo "   tail -f /tmp/frontend.log"
