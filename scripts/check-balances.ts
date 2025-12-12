import { ElectrumNetworkProvider } from 'cashscript';

const provider = new ElectrumNetworkProvider('chipnet');

const wallets = {
  'Coordinator': 'bchtest:qr22waedklejd424gha7m9p7r8gth7e9dqmv53v2dg',
  'Alice': 'bchtest:qqftcumd36cyhfwtjp9qnjfuhl0j8wcfruejntd2xt',
  'Bob': 'bchtest:qqw2eecy8ksd547zcyjajeg3rrqqh7y8usrn0wqaaz',
  'Oracle': 'bchtest:qpz4wh04x689muttv06a35q76yvdz7awjglyqf6ds9'
};

async function checkBalances() {
  console.log('=== Current Wallet Balances ===\n');
  
  let needsFunding = false;
  
  for (const [name, address] of Object.entries(wallets)) {
    const utxos = await provider.getUtxos(address);
    const bchUtxos = utxos.filter(u => !u.token);
    const tokenUtxos = utxos.filter(u => u.token);
    const balance = bchUtxos.reduce((sum, u) => sum + u.satoshis, 0n);
    
    let status: string;
    if (balance < 50000n) {
      status = '⚠️  LOW - needs funding!';
      needsFunding = true;
    } else if (balance < 100000n) {
      status = '⚡ Getting low';
    } else {
      status = '✅ Good';
    }
    
    console.log(`${name}:`);
    console.log(`  Balance: ${balance} sats (${(Number(balance) / 100_000_000).toFixed(8)} tBCH)`);
    console.log(`  BCH UTXOs: ${bchUtxos.length}`);
    console.log(`  Token UTXOs: ${tokenUtxos.length}`);
    console.log(`  Status: ${status}`);
    console.log();
  }
  
  if (needsFunding) {
    console.log('💡 Fund wallets at: https://tbch.googol.cash/');
  } else {
    console.log('✅ All wallets have sufficient balance for testing!');
  }
}

checkBalances();
