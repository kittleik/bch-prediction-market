/**
 * Broadcast raw transaction hex directly
 */

import { ElectrumNetworkProvider } from 'cashscript';

async function main() {
  // The post-genesis TX hex from the fresh e2e test
  const postGenesisTxHex = '02000000021e40be0b4e49f90e501ee3faf0ddadd0351e7843b5a8f38f8162c0127f3dfbeb0000000064411bef6481753b8d70ea46f4f8573439f44171587da800fb5403f0a2ea804c6e242eeaf18529e312812c14005be9ec8d18c5ff865f3d547c6ee01498c354ab1d1961210249a00f1ff7ab1c451a040555fbbb650014e239a8476f41de99e5a97dc8b8ac71feffffffc35cbfa395b650ab647245dea2ee066a4e49b2f7c8fe82183a370b8200aa5cbc0600000064419f425304e0b75b64233908640fd3e642fa79f60a9a06665c7531b6dbd9d5736b0a3a431a5073e2f0a0b8c05806972d178d7001ff608087f286b18b7ce42531b461210249a00f1ff7ab1c451a040555fbbb650014e239a8476f41de99e5a97dc8b8ac71feffffff03e8030000000000003bef874217d63b884b87ee40fb617fe58af18eec1dc5b478754e15b92e1cc1d339ea2276a91412bc736d8eb04ba5cb904a09c93cbfdf23bb091f88ace8030000000000003eef874217d63b884b87ee40fb617fe58af18eec1dc5b478754e15b92e1cc1d339ea10fdf40176a91412bc736d8eb04ba5cb904a09c93cbfdf23bb091f88ac1ca20000000000001976a91412bc736d8eb04ba5cb904a09c93cbfdf23bb091f88ac00000000';
  
  console.log('='.repeat(60));
  console.log('BROADCASTING RAW TX HEX');
  console.log('='.repeat(60));
  
  console.log('\nTX hex length:', postGenesisTxHex.length);
  console.log('First 100 chars:', postGenesisTxHex.slice(0, 100));
  
  const provider = new ElectrumNetworkProvider('chipnet');
  
  console.log('\nBroadcasting...');
  try {
    const txid = await provider.sendRawTransaction(postGenesisTxHex);
    console.log('\n✅ SUCCESS!');
    console.log('TXID:', txid);
  } catch (error: any) {
    console.log('\n❌ FAILED');
    console.log('Error:', error.message);
  }
  
  // Also try with a different Electrum server
  console.log('\n\nTrying with a different Electrum server...');
  
  // Connect to a specific chipnet server
  const specificProvider = new ElectrumNetworkProvider('chipnet');
  
  try {
    const txid = await specificProvider.sendRawTransaction(postGenesisTxHex);
    console.log('\n✅ SUCCESS!');
    console.log('TXID:', txid);
  } catch (error: any) {
    console.log('\n❌ FAILED');
    console.log('Error:', error.message);
  }
  
  process.exit(0);
}

main().catch(console.error);

