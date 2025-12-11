export default {
  contractName: 'OracleDemo',
  constructorInputs: [
    {
      name: 'ownerPk',
      type: 'pubkey',
    },
    {
      name: 'oraclePk',
      type: 'pubkey',
    },
    {
      name: 'minBlock',
      type: 'int',
    },
    {
      name: 'targetOutcome',
      type: 'int',
    },
  ],
  abi: [
    {
      name: 'spend',
      inputs: [
        {
          name: 'ownerSig',
          type: 'sig',
        },
        {
          name: 'oracleSig',
          type: 'datasig',
        },
        {
          name: 'oracleMessage',
          type: 'bytes',
        },
      ],
    },
    {
      name: 'refund',
      inputs: [
        {
          name: 'ownerSig',
          type: 'sig',
        },
      ],
    },
  ],
  bytecode: 'OP_4 OP_PICK OP_0 OP_NUMEQUAL OP_IF OP_7 OP_PICK OP_4 OP_SPLIT OP_4 OP_SPLIT OP_ROT OP_BIN2NUM OP_ROT OP_BIN2NUM OP_ROT OP_BIN2NUM OP_2 OP_PICK OP_6 OP_ROLL OP_GREATERTHANOREQUAL OP_VERIFY OP_ROT OP_CHECKLOCKTIMEVERIFY OP_DROP OP_4 OP_ROLL OP_NUMEQUALVERIFY OP_5 OP_ROLL OP_6 OP_ROLL OP_4 OP_ROLL OP_CHECKDATASIGVERIFY OP_3 OP_ROLL OP_ROT OP_CHECKSIG OP_NIP OP_NIP OP_ELSE OP_4 OP_ROLL OP_1 OP_NUMEQUALVERIFY e803 OP_CHECKSEQUENCEVERIFY OP_DROP OP_4 OP_ROLL OP_SWAP OP_CHECKSIG OP_NIP OP_NIP OP_NIP OP_ENDIF',
  source: 'pragma cashscript ^0.12.0;\n\n/**\n * OracleDemo Contract\n * \n * A simple contract demonstrating oracle signature verification patterns\n * that will be used in the prediction market for outcome resolution.\n * \n * Based on the HodlVault pattern from CashScript examples.\n * \n * Oracle Message Format (9 bytes):\n *   - bytes4 blockHeight (little-endian)\n *   - bytes4 price/data (little-endian) \n *   - bytes1 outcome (0 or 1)\n * \n * The contract locks funds that can only be spent when:\n *   1. The oracle signs a message with a specific outcome\n *   2. The block height in the message is >= minBlock (prevents replay)\n *   3. The current tx.time is >= the block height (prevents future data)\n *   4. The owner also signs the transaction\n */\ncontract OracleDemo(\n    pubkey ownerPk,      // Owner\'s public key (can spend with oracle approval)\n    pubkey oraclePk,     // Oracle\'s public key (signs outcome data)\n    int minBlock,        // Minimum block height (prevents stale oracle data)\n    int targetOutcome    // Required outcome (0 or 1) to unlock funds\n) {\n    /**\n     * Spend funds when oracle confirms the target outcome\n     * \n     * @param ownerSig - Owner\'s transaction signature\n     * @param oracleSig - Oracle\'s data signature (signs the message, not the tx)\n     * @param oracleMessage - Oracle data: blockHeight (4) + price (4) + outcome (1)\n     */\n    function spend(sig ownerSig, datasig oracleSig, bytes oracleMessage) {\n        // Parse the oracle message\n        // Split into: blockHeight (4 bytes) + remaining (5 bytes)\n        bytes4 blockHeightBin, bytes remaining = oracleMessage.split(4);\n        // Split remaining into: price (4 bytes) + outcome (1 byte)\n        bytes4 priceBin, bytes outcomeBin = remaining.split(4);\n        \n        // Convert to integers\n        int blockHeight = int(blockHeightBin);\n        int price = int(priceBin);\n        int outcome = int(outcomeBin);\n        \n        // Log values for debugging\n        console.log("Block height:", blockHeight);\n        console.log("Price:", price);\n        console.log("Outcome:", outcome);\n        \n        // Validate timing constraints\n        // Block height must be at or after minBlock (prevents replay of old data)\n        require(blockHeight >= minBlock, "Oracle data too old");\n        \n        // Transaction time must be at or after the block height\n        // This ensures the oracle data is not from the future\n        require(tx.time >= blockHeight, "Block height in future");\n        \n        // Validate outcome matches target\n        require(outcome == targetOutcome, "Outcome does not match target");\n        \n        // Verify oracle signature over the message\n        // checkDataSig verifies that oracleSig is a valid signature of oracleMessage by oraclePk\n        require(checkDataSig(oracleSig, oracleMessage, oraclePk), "Invalid oracle signature");\n        \n        // Verify owner\'s transaction signature\n        require(checkSig(ownerSig, ownerPk), "Invalid owner signature");\n    }\n    \n    /**\n     * Emergency refund - owner can reclaim after a long timeout\n     * This is a safety mechanism if oracle becomes unavailable\n     * \n     * @param ownerSig - Owner\'s transaction signature\n     */\n    function refund(sig ownerSig) {\n        // Require 1000 blocks (~1 week) of aging\n        require(this.age >= 1000, "Too early for refund");\n        \n        // Verify owner signature\n        require(checkSig(ownerSig, ownerPk), "Invalid owner signature");\n    }\n}\n\n',
  debug: {
    bytecode: '5479009c635779547f547f7b817b817b815279567aa2697bb175547a9d557a567a547abb537a7bac777767547a519d02e803b275547a7cac77777768',
    sourceMap: '35:4:69:5;;;;;38:49:38:62;;:69::70;:49::71:1;40:60:40:61:0;:44::62:1;43:30:43:44:0;:26::45:1;44:24:44:32:0;:20::33:1;45:26:45:36:0;:22::37:1;54:16:54:27:0;;:31::39;;:16:::1;:8::64;58:27:58:38:0;:8::66:1;;61:27:61:40:0;;:8::75:1;65:29:65:38:0;;:40::53;;:55::63;;:8::94:1;68:25:68:33:0;;:35::42;:8::72:1;35:4:69:5;;;77::83::0;;;;79:28:79:32;:8::58:1;;82:25:82:33:0;;:35::42;:8::72:1;77:4:83:5;;;22:0:84:1',
    logs: [
      {
        ip: 21,
        line: 48,
        data: [
          'Block height:',
          {
            stackIndex: 2,
            type: 'int',
            ip: 21,
          },
        ],
      },
      {
        ip: 21,
        line: 49,
        data: [
          'Price:',
          {
            stackIndex: 1,
            type: 'int',
            ip: 21,
          },
        ],
      },
      {
        ip: 21,
        line: 50,
        data: [
          'Outcome:',
          {
            stackIndex: 0,
            type: 'int',
            ip: 21,
          },
        ],
      },
    ],
    requires: [
      {
        ip: 26,
        line: 54,
        message: 'Oracle data too old',
      },
      {
        ip: 28,
        line: 58,
        message: 'Block height in future',
      },
      {
        ip: 32,
        line: 61,
        message: 'Outcome does not match target',
      },
      {
        ip: 39,
        line: 65,
        message: 'Invalid oracle signature',
      },
      {
        ip: 44,
        line: 68,
        message: 'Invalid owner signature',
      },
      {
        ip: 52,
        line: 79,
        message: 'Too early for refund',
      },
      {
        ip: 58,
        line: 82,
        message: 'Invalid owner signature',
      },
    ],
  },
  compiler: {
    name: 'cashc',
    version: '0.12.0',
  },
  updatedAt: '2025-12-09T21:11:10.033Z',
} as const;
