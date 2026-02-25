// Seed local MongoDB from the live production APIs
import { MongoClient } from 'mongodb';

const COORD_URL = 'https://coord.predict.dead.baby';
const ORDERBOOK_URL = 'https://orders.predict.dead.baby';
const MONGO_URI = 'mongodb://127.0.0.1:27017/bchpredict';

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

async function main() {
  console.log('Connecting to MongoDB...');
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  const db = client.db();

  // 1. Fetch all markets
  console.log('Fetching markets from live coordinator...');
  const markets = await fetchJson(`${COORD_URL}/markets`);
  console.log(`  Got ${markets.length} markets`);

  // 2. Fetch linked market groups
  console.log('Fetching linked market groups...');
  let linkedGroups = [];
  try {
    linkedGroups = await fetchJson(`${COORD_URL}/linked-markets`);
    console.log(`  Got ${linkedGroups.length} linked groups`);
  } catch (e) {
    console.log(`  Failed: ${e.message}`);
  }

  // 3. Fetch orders for all markets
  console.log('Fetching orders from orderbook...');
  let allOrders = [];
  let allTrades = [];
  for (const market of markets) {
    try {
      const orders = await fetchJson(`${ORDERBOOK_URL}/markets/${market.id}/fillable`);
      if (orders?.length) allOrders.push(...orders);
    } catch (e) {}
    try {
      const trades = await fetchJson(`${ORDERBOOK_URL}/markets/${market.id}/trades`);
      if (trades?.length) allTrades.push(...trades);
    } catch (e) {}
  }
  console.log(`  Got ${allOrders.length} orders, ${allTrades.length} trades`);

  // 4. Clear and insert markets
  console.log('Seeding markets...');
  await db.collection('markets').deleteMany({});
  if (markets.length > 0) {
    // Transform to DB format
    const marketDocs = markets.map(m => ({
      _id: m.id,
      question: m.question,
      oraclePk: m.oraclePk,
      minResolutionBlock: m.minResolutionBlock,
      createdAt: new Date(m.createdAt).getTime(),
      status: m.status,
      yesCategory: m.yesCategory,
      noCategory: m.noCategory,
      contractAddress: m.contractAddress,
      yesCategoryTxid: m.yesCategoryTxid,
      noCategoryTxid: m.noCategoryTxid,
      activatedAt: m.activatedAt ? new Date(m.activatedAt).getTime() : null,
      genesisTxid: m.genesisTxid,
      outcome: m.outcome || null,
      isPartOfGroup: m.isPartOfGroup || false,
      linkedGroupId: m.groupId || null,
      linkedOutcomeIndex: m.linkedOutcomeIndex ?? null,
      linkedOutcomeName: m.linkedOutcomeName || null,
      totalOutcomes: m.totalOutcomes || null,
      category: m.category || null,
      subcategory: m.subcategory || null,
      description: m.description || null,
      resolutionDate: m.resolutionDate ? new Date(m.resolutionDate).getTime() : null,
      resolutionCriteria: m.resolutionCriteria || null,
      groupName: m.groupName || null,
      walletDerivationIndex: m.walletDerivationIndex ?? null,
      walletDerivationType: m.walletDerivationType || null,
      walletPublicKeyHash: m.walletPublicKeyHash || null,
      lastYesPrice: m.lastYesPrice ?? null,
      lastNoPrice: m.lastNoPrice ?? null,
      tokenSupply: m.totalSupply || '1000000000000000',
      resolvedAt: m.resolvedAt ? new Date(m.resolvedAt).getTime() : null,
    }));
    await db.collection('markets').insertMany(marketDocs);
    console.log(`  Inserted ${marketDocs.length} markets`);
  }

  // 5. Seed linked groups
  if (linkedGroups.length > 0) {
    console.log('Seeding linked groups...');
    await db.collection('linkedMarkets').deleteMany({});
    const groupDocs = linkedGroups.map(g => ({
      _id: g.id,
      name: g.name,
      description: g.description || '',
      outcomes: g.outcomes,
      marketIds: g.marketIds,
      oraclePk: g.oraclePk,
      minResolutionBlock: g.minResolutionBlock || 0,
      status: g.status,
      createdAt: new Date(g.createdAt).getTime(),
      category: g.category || null,
      subcategory: g.subcategory || null,
    }));
    await db.collection('linkedMarkets').insertMany(groupDocs);
    console.log(`  Inserted ${groupDocs.length} linked groups`);
  }

  // 6. Seed trades
  if (allTrades.length > 0) {
    console.log('Seeding trades...');
    await db.collection('trades').deleteMany({});
    await db.collection('trades').insertMany(allTrades.map(t => ({
      ...t,
      createdAt: t.createdAt ? new Date(t.createdAt).getTime() : Date.now(),
    })));
    console.log(`  Inserted ${allTrades.length} trades`);
  }

  // 7. Seed orders
  if (allOrders.length > 0) {
    console.log('Seeding orders...');
    await db.collection('orders').deleteMany({});
    await db.collection('orders').insertMany(allOrders.map(o => ({
      ...o,
      _id: o.id || o._id,
      createdAt: o.createdAt ? new Date(o.createdAt).getTime() : Date.now(),
    })));
    console.log(`  Inserted ${allOrders.length} orders`);
  }

  // 8. Set derivation counters to max used
  const maxBinary = Math.max(0, ...markets.filter(m => m.walletDerivationType === 'binary').map(m => m.walletDerivationIndex || 0));
  const maxLinked = Math.max(0, ...markets.filter(m => m.walletDerivationType === 'linked').map(m => m.walletDerivationIndex || 0));
  await db.collection('derivationCounters').deleteMany({});
  await db.collection('derivationCounters').insertMany([
    { _id: 'binary', currentIndex: maxBinary + 1 },
    { _id: 'linked', currentIndex: maxLinked + 1 },
  ]);
  console.log(`  Set derivation counters: binary=${maxBinary + 1}, linked=${maxLinked + 1}`);

  await client.close();
  console.log('\n✅ Database seeded from live! Restart coordinator + orderbook to pick up the data.');
}

main().catch(e => { console.error(e); process.exit(1); });
