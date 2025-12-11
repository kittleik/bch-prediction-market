export default {
  contractName: 'ConditionalTokens',
  constructorInputs: [
    {
      name: 'yesCategory',
      type: 'bytes32',
    },
    {
      name: 'noCategory',
      type: 'bytes32',
    },
    {
      name: 'oraclePk',
      type: 'pubkey',
    },
    {
      name: 'minResolutionBlock',
      type: 'int',
    },
  ],
  abi: [
    {
      name: 'mint',
      inputs: [
        {
          name: 'depositAmount',
          type: 'int',
        },
      ],
    },
    {
      name: 'merge',
      inputs: [
        {
          name: 'mergeAmount',
          type: 'int',
        },
      ],
    },
    {
      name: 'redeem',
      inputs: [
        {
          name: 'redeemAmount',
          type: 'int',
        },
      ],
    },
    {
      name: 'resolve',
      inputs: [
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
  ],
  bytecode: 'OP_4 OP_PICK OP_0 OP_NUMEQUAL OP_IF OP_INPUTINDEX OP_0 OP_NUMEQUALVERIFY OP_0 OP_UTXOTOKENCOMMITMENT OP_DUP OP_1 OP_SPLIT OP_DROP 00 OP_EQUALVERIFY OP_0 OP_OUTPUTBYTECODE OP_0 OP_UTXOBYTECODE OP_EQUALVERIFY OP_0 OP_OUTPUTTOKENCOMMITMENT OP_EQUALVERIFY OP_0 OP_OUTPUTVALUE OP_0 OP_UTXOVALUE OP_7 OP_PICK OP_ADD OP_GREATERTHANOREQUAL OP_VERIFY OP_1 OP_OUTPUTTOKENCATEGORY OP_EQUALVERIFY OP_1 OP_OUTPUTTOKENAMOUNT OP_5 OP_PICK OP_NUMEQUALVERIFY OP_2 OP_OUTPUTTOKENCATEGORY OP_EQUALVERIFY OP_2 OP_OUTPUTTOKENAMOUNT OP_4 OP_ROLL OP_NUMEQUALVERIFY OP_TXOUTPUTCOUNT OP_4 OP_LESSTHANOREQUAL OP_VERIFY OP_TXOUTPUTCOUNT OP_4 OP_NUMEQUAL OP_IF OP_3 OP_OUTPUTTOKENCATEGORY OP_0 OP_EQUALVERIFY OP_ENDIF OP_2DROP OP_DROP OP_1 OP_ELSE OP_4 OP_PICK OP_1 OP_NUMEQUAL OP_IF OP_INPUTINDEX OP_0 OP_NUMEQUALVERIFY OP_0 OP_UTXOTOKENCOMMITMENT OP_DUP OP_1 OP_SPLIT OP_DROP 00 OP_EQUALVERIFY OP_1 OP_UTXOTOKENCATEGORY OP_ROT OP_EQUALVERIFY OP_1 OP_UTXOTOKENAMOUNT OP_6 OP_PICK OP_GREATERTHANOREQUAL OP_VERIFY OP_2 OP_UTXOTOKENCATEGORY OP_ROT OP_EQUALVERIFY OP_2 OP_UTXOTOKENAMOUNT OP_5 OP_PICK OP_GREATERTHANOREQUAL OP_VERIFY OP_0 OP_OUTPUTBYTECODE OP_0 OP_UTXOBYTECODE OP_EQUALVERIFY OP_0 OP_OUTPUTTOKENCOMMITMENT OP_EQUALVERIFY e803 OP_0 OP_OUTPUTVALUE OP_0 OP_UTXOVALUE OP_6 OP_PICK OP_SUB OP_2 OP_PICK OP_SUB OP_GREATERTHANOREQUAL OP_VERIFY OP_1 OP_OUTPUTBYTECODE OP_1 OP_UTXOBYTECODE OP_EQUALVERIFY OP_1 OP_OUTPUTVALUE OP_5 OP_ROLL OP_ROT OP_SUB OP_GREATERTHANOREQUAL OP_VERIFY OP_1 OP_OUTPUTTOKENCATEGORY OP_0 OP_EQUALVERIFY OP_TXOUTPUTCOUNT OP_4 OP_LESSTHANOREQUAL OP_NIP OP_NIP OP_NIP OP_ELSE OP_4 OP_PICK OP_2 OP_NUMEQUAL OP_IF OP_INPUTINDEX OP_0 OP_NUMEQUALVERIFY OP_0 OP_UTXOTOKENCOMMITMENT OP_DUP OP_1 OP_SPLIT OP_1 OP_SPLIT OP_DROP OP_SWAP OP_1 OP_EQUALVERIFY OP_1 OP_EQUAL OP_IF OP_1 OP_UTXOTOKENCATEGORY OP_2 OP_PICK OP_EQUALVERIFY OP_ELSE OP_1 OP_UTXOTOKENCATEGORY OP_3 OP_PICK OP_EQUALVERIFY OP_ENDIF OP_1 OP_UTXOTOKENAMOUNT OP_7 OP_PICK OP_GREATERTHANOREQUAL OP_VERIFY OP_0 OP_OUTPUTBYTECODE OP_0 OP_UTXOBYTECODE OP_EQUALVERIFY OP_0 OP_OUTPUTTOKENCOMMITMENT OP_EQUALVERIFY e803 OP_0 OP_OUTPUTVALUE OP_0 OP_UTXOVALUE OP_8 OP_PICK OP_SUB OP_2 OP_PICK OP_SUB OP_GREATERTHANOREQUAL OP_VERIFY OP_1 OP_OUTPUTBYTECODE OP_1 OP_UTXOBYTECODE OP_EQUALVERIFY OP_1 OP_OUTPUTVALUE OP_7 OP_ROLL OP_ROT OP_SUB OP_GREATERTHANOREQUAL OP_VERIFY OP_1 OP_OUTPUTTOKENCATEGORY OP_0 OP_EQUALVERIFY OP_TXOUTPUTCOUNT OP_3 OP_LESSTHANOREQUAL OP_VERIFY OP_2DROP OP_2DROP OP_DROP OP_1 OP_ELSE OP_4 OP_ROLL OP_3 OP_NUMEQUALVERIFY OP_INPUTINDEX OP_0 OP_NUMEQUALVERIFY OP_0 OP_UTXOTOKENCOMMITMENT OP_1 OP_SPLIT OP_DROP 00 OP_EQUALVERIFY OP_5 OP_PICK OP_4 OP_SPLIT OP_OVER OP_BIN2NUM OP_SWAP OP_BIN2NUM OP_OVER OP_7 OP_ROLL OP_GREATERTHANOREQUAL OP_VERIFY OP_SWAP OP_CHECKLOCKTIMEVERIFY OP_DROP OP_DUP OP_0 OP_NUMEQUAL OP_OVER OP_1 OP_NUMEQUAL OP_BOOLOR OP_VERIFY OP_5 OP_ROLL OP_6 OP_ROLL OP_6 OP_ROLL OP_CHECKDATASIGVERIFY OP_1 OP_SWAP OP_1 OP_NUM2BIN OP_CAT OP_SWAP OP_CAT OP_0 OP_OUTPUTBYTECODE OP_0 OP_UTXOBYTECODE OP_EQUALVERIFY OP_0 OP_OUTPUTTOKENCOMMITMENT OP_EQUALVERIFY OP_0 OP_OUTPUTVALUE OP_0 OP_UTXOVALUE e803 OP_SUB OP_GREATERTHANOREQUAL OP_VERIFY OP_TXOUTPUTCOUNT OP_1 OP_NUMEQUAL OP_NIP OP_NIP OP_ENDIF OP_ENDIF OP_ENDIF',
  source: 'pragma cashscript ^0.12.0;\n\n/**\n * ConditionalTokens Contract (MVP)\n * \n * Core prediction market primitive that manages YES/NO outcome tokens.\n * Users can:\n *   1. mint() - Deposit BCH, receive equal amounts of YES and NO tokens\n *   2. redeem() - After market resolution, exchange winning tokens for BCH\n *   3. merge() - Exchange equal YES/NO tokens back to BCH (exit before resolution)\n * \n * Token Design:\n *   - YES tokens: fungible tokens with yesCategory\n *   - NO tokens: fungible tokens with noCategory\n *   - Both are minted 1:1 with deposited BCH (1 sat = 1 YES + 1 NO)\n *   - After resolution, winning tokens can be redeemed 1:1 for BCH\n * \n * Contract State (stored in NFT commitment - 40 bytes max):\n *   - bytes1 resolved: 0x00 = unresolved, 0x01 = resolved\n *   - bytes1 outcome: 0x00 = NO won, 0x01 = YES won (only valid if resolved)\n *   - bytes4 resolutionBlock: block height when resolved (0 if unresolved)\n * \n * The contract holds:\n *   - Minting NFT (for creating YES/NO tokens)\n *   - BCH collateral\n *   - Contract state in NFT commitment\n */\ncontract ConditionalTokens(\n    bytes32 yesCategory,    // Token category for YES outcome tokens\n    bytes32 noCategory,     // Token category for NO outcome tokens  \n    pubkey oraclePk,        // Oracle public key for resolution\n    int minResolutionBlock  // Minimum block for resolution (prevents early resolution)\n) {\n    /**\n     * Mint new YES/NO token pairs by depositing BCH\n     * \n     * Input 0: Contract UTXO with minting NFT\n     * Input 1+: Depositor\'s BCH UTXOs\n     * \n     * Output 0: Contract with updated BCH balance\n     * Output 1: YES tokens to depositor  \n     * Output 2: NO tokens to depositor\n     * Output 3: Optional BCH change to depositor\n     */\n    function mint(int depositAmount) {\n        // Contract must be first input\n        require(this.activeInputIndex == 0, "Contract must be first input");\n        \n        // Parse contract state from NFT commitment\n        bytes commitment = tx.inputs[0].nftCommitment;\n        bytes1 resolved = commitment.split(1)[0];\n        \n        // Market must not be resolved\n        require(resolved == 0x00, "Market already resolved");\n        \n        // Contract must continue with same state\n        require(\n            tx.outputs[0].lockingBytecode == tx.inputs[0].lockingBytecode,\n            "Contract must continue"\n        );\n        require(\n            tx.outputs[0].nftCommitment == commitment,\n            "State must not change"\n        );\n        \n        // BCH balance must increase by deposit amount\n        require(\n            tx.outputs[0].value >= tx.inputs[0].value + depositAmount,\n            "Must deposit BCH"\n        );\n        \n        // Output 1: YES tokens to depositor (equal to deposit amount)\n        require(\n            tx.outputs[1].tokenCategory == yesCategory,\n            "Output 1 must be YES tokens"\n        );\n        require(\n            tx.outputs[1].tokenAmount == depositAmount,\n            "YES amount must equal deposit"\n        );\n        \n        // Output 2: NO tokens to depositor (equal to deposit amount)\n        require(\n            tx.outputs[2].tokenCategory == noCategory,\n            "Output 2 must be NO tokens"\n        );\n        require(\n            tx.outputs[2].tokenAmount == depositAmount,\n            "NO amount must equal deposit"\n        );\n        \n        // Limit outputs to prevent unauthorized minting\n        require(tx.outputs.length <= 4, "Too many outputs");\n        \n        // Optional change output must not have tokens\n        if (tx.outputs.length == 4) {\n            require(\n                tx.outputs[3].tokenCategory == 0x,\n                "Change must not have tokens"\n            );\n        }\n        \n        console.log("Minted pairs:", depositAmount);\n    }\n    \n    /**\n     * Merge equal YES/NO tokens back to BCH\n     * Allows exiting position before market resolution\n     * \n     * Input 0: Contract UTXO\n     * Input 1: YES tokens to burn\n     * Input 2: NO tokens to burn\n     * \n     * Output 0: Contract with reduced BCH\n     * Output 1: BCH to user\n     * Output 2-3: Optional token change outputs\n     */\n    function merge(int mergeAmount) {\n        // Contract must be first input\n        require(this.activeInputIndex == 0, "Contract must be first input");\n        \n        // Parse contract state\n        bytes commitment = tx.inputs[0].nftCommitment;\n        bytes1 resolved = commitment.split(1)[0];\n        \n        // Market must not be resolved\n        require(resolved == 0x00, "Market already resolved");\n        \n        // Input 1 must be YES tokens\n        require(\n            tx.inputs[1].tokenCategory == yesCategory,\n            "Input 1 must be YES tokens"\n        );\n        require(\n            tx.inputs[1].tokenAmount >= mergeAmount,\n            "Insufficient YES tokens"\n        );\n        \n        // Input 2 must be NO tokens  \n        require(\n            tx.inputs[2].tokenCategory == noCategory,\n            "Input 2 must be NO tokens"\n        );\n        require(\n            tx.inputs[2].tokenAmount >= mergeAmount,\n            "Insufficient NO tokens"\n        );\n        \n        // Contract must continue with same state\n        require(\n            tx.outputs[0].lockingBytecode == tx.inputs[0].lockingBytecode,\n            "Contract must continue"\n        );\n        require(\n            tx.outputs[0].nftCommitment == commitment,\n            "State must not change"\n        );\n        \n        // Release BCH to user (minus small fee for miner)\n        int minerFee = 1000;\n        require(\n            tx.outputs[0].value >= tx.inputs[0].value - mergeAmount - minerFee,\n            "Incorrect BCH release"\n        );\n        \n        // Output 1: BCH to user (same address as token input)\n        require(\n            tx.outputs[1].lockingBytecode == tx.inputs[1].lockingBytecode,\n            "BCH must go to token provider"\n        );\n        require(\n            tx.outputs[1].value >= mergeAmount - minerFee,\n            "Must release BCH to user"\n        );\n        require(\n            tx.outputs[1].tokenCategory == 0x,\n            "User output must not have tokens"\n        );\n        \n        // Handle token change outputs (optional)\n        // Tokens are burned if not returned - TransactionBuilder handles this\n        require(tx.outputs.length <= 4, "Too many outputs");\n        \n        console.log("Merged pairs:", mergeAmount);\n    }\n    \n    /**\n     * Redeem winning tokens for BCH after market resolution\n     * \n     * Input 0: Contract UTXO (resolved state)\n     * Input 1: Winning tokens to redeem\n     * \n     * Output 0: Contract with reduced BCH\n     * Output 1: BCH to winner\n     * Output 2: Optional token change\n     */\n    function redeem(int redeemAmount) {\n        // Contract must be first input\n        require(this.activeInputIndex == 0, "Contract must be first input");\n        \n        // Parse contract state\n        bytes commitment = tx.inputs[0].nftCommitment;\n        bytes1 resolvedByte, bytes remaining = commitment.split(1);\n        bytes1 outcomeByte = remaining.split(1)[0];\n        \n        // Market must be resolved\n        require(resolvedByte == 0x01, "Market not resolved");\n        \n        // Determine winning token category based on outcome and verify input\n        if (outcomeByte == 0x01) {\n            // YES won - input must be YES tokens\n            require(\n                tx.inputs[1].tokenCategory == yesCategory,\n                "Must provide winning tokens (YES)"\n            );\n        } else {\n            // NO won - input must be NO tokens\n            require(\n                tx.inputs[1].tokenCategory == noCategory,\n                "Must provide winning tokens (NO)"\n            );\n        }\n        require(\n            tx.inputs[1].tokenAmount >= redeemAmount,\n            "Insufficient winning tokens"\n        );\n        \n        // Contract must continue\n        require(\n            tx.outputs[0].lockingBytecode == tx.inputs[0].lockingBytecode,\n            "Contract must continue"\n        );\n        require(\n            tx.outputs[0].nftCommitment == commitment,\n            "State must not change"  \n        );\n        \n        // Release BCH to winner\n        int minerFee = 1000;\n        require(\n            tx.outputs[0].value >= tx.inputs[0].value - redeemAmount - minerFee,\n            "Incorrect BCH release"\n        );\n        \n        // Output 1: BCH to winner (same address as token input)\n        require(\n            tx.outputs[1].lockingBytecode == tx.inputs[1].lockingBytecode,\n            "BCH must go to token provider"\n        );\n        require(\n            tx.outputs[1].value >= redeemAmount - minerFee,\n            "Must release BCH"\n        );\n        require(\n            tx.outputs[1].tokenCategory == 0x,\n            "Winner output must not have tokens"\n        );\n        \n        require(tx.outputs.length <= 3, "Too many outputs");\n        \n        console.log("Redeemed:", redeemAmount);\n    }\n    \n    /**\n     * Resolve the market using oracle signature\n     * \n     * @param oracleSig - Oracle\'s datasig over the outcome message\n     * @param oracleMessage - Format: blockHeight (4) + outcome (1)\n     */\n    function resolve(datasig oracleSig, bytes oracleMessage) {\n        // Contract must be first input\n        require(this.activeInputIndex == 0, "Contract must be first input");\n        \n        // Parse current state\n        bytes commitment = tx.inputs[0].nftCommitment;\n        bytes1 resolved = commitment.split(1)[0];\n        \n        // Market must not already be resolved\n        require(resolved == 0x00, "Already resolved");\n        \n        // Parse oracle message: blockHeight (4 bytes) + outcome (1 byte)\n        bytes4 blockHeightBin, bytes outcomeBin = oracleMessage.split(4);\n        int blockHeight = int(blockHeightBin);\n        int outcome = int(outcomeBin);\n        \n        // Validate timing\n        require(blockHeight >= minResolutionBlock, "Resolution too early");\n        require(tx.time >= blockHeight, "Block height in future");\n        \n        // Validate outcome (must be 0 or 1)\n        require(outcome == 0 || outcome == 1, "Invalid outcome");\n        \n        // Verify oracle signature\n        require(checkDataSig(oracleSig, oracleMessage, oraclePk), "Invalid oracle signature");\n        \n        // Build new state: resolved (0x01) + outcome + blockHeight\n        bytes newState = 0x01 + bytes1(outcome) + blockHeightBin;\n        \n        // Contract must continue with updated state\n        require(\n            tx.outputs[0].lockingBytecode == tx.inputs[0].lockingBytecode,\n            "Contract must continue"\n        );\n        require(\n            tx.outputs[0].nftCommitment == newState,\n            "Invalid new state"\n        );\n        \n        // BCH must stay in contract\n        require(\n            tx.outputs[0].value >= tx.inputs[0].value - 1000,\n            "Cannot withdraw during resolution"\n        );\n        \n        // Only allow contract output during resolution\n        require(tx.outputs.length == 1, "Only contract output allowed");\n        \n        console.log("Market resolved with outcome:", outcome);\n    }\n}\n\n',
  debug: {
    bytecode: '5479009c63c0009d00cf76517f7501008800cd00c78800d28800cc00c6577993a26951d18851d355799d52d18852d3547a9dc454a169c4549c6353d10088686d7551675479519c63c0009d00cf76517f7501008851ce7b8851d05679a26952ce7b8852d05579a26900cd00c78800d28802e80300cc00c6567994527994a26951cd51c78851cc557a7b94a26951d10088c454a1777777675479529c63c0009d00cf76517f517f757c518851876351ce5279886751ce5379886851d05779a26900cd00c78800d28802e80300cc00c6587994527994a26951cd51c78851cc577a7b94a26951d10088c453a1696d6d755167547a539dc0009d00cf517f750100885579547f78817c8178577aa2697cb17576009c78519c9b69557a567a567abb517c51807e7c7e00cd00c78800d28800cc00c602e80394a269c4519c7777686868',
    sourceMap: '45:4:104:5;;;;;47:16:47:37;:41::42;:8::76:1;50:37:50:38:0;:27::53:1;51:26:51:36:0;:43::44;:26::45:1;:::48;54:28:54:32:0;:8::61:1;58:23:58:24:0;:12::41:1;:55::56:0;:45::73:1;57:8:60:10;62:23:62:24:0;:12::39:1;61:8:64:10;68:23:68:24:0;:12::31:1;:45::46:0;:35::53:1;:56::69:0;;:35:::1;:12;67:8:70:10;74:23:74:24:0;:12::39:1;73:8:76:10;78:23:78:24:0;:12::37:1;:41::54:0;;77:8:80:10:1;84:23:84:24:0;:12::39:1;83:8:86:10;88:23:88:24:0;:12::37:1;:41::54:0;;87:8:90:10:1;93:16:93:33:0;:37::38;:16:::1;:8::60;96:12:96:29:0;:33::34;:12:::1;:36:101:9:0;98:27:98:28;:16::43:1;:47::49:0;97:12:100:14:1;96:36:101:9;45:4:104:5;;;;118::185::0;;;;;120:16:120:37;:41::42;:8::76:1;123:37:123:38:0;:27::53:1;124:26:124:36:0;:43::44;:26::45:1;:::48;127:28:127:32:0;:8::61:1;131:22:131:23:0;:12::38:1;:42::53:0;130:8:133:10:1;135:22:135:23:0;:12::36:1;:40::51:0;;:12:::1;134:8:137:10;141:22:141:23:0;:12::38:1;:42::52:0;140:8:143:10:1;145:22:145:23:0;:12::36:1;:40::51:0;;:12:::1;144:8:147:10;151:23:151:24:0;:12::41:1;:55::56:0;:45::73:1;150:8:153:10;155:23:155:24:0;:12::39:1;154:8:157:10;160:23:160:27:0;162::162:24;:12::31:1;:45::46:0;:35::53:1;:56::67:0;;:35:::1;:70::78:0;;:35:::1;:12;161:8:164:10;168:23:168:24:0;:12::41:1;:55::56:0;:45::73:1;167:8:170:10;172:23:172:24:0;:12::31:1;:35::46:0;;:49::57;:35:::1;:12;171:8:174:10;176:23:176:24:0;:12::39:1;:43::45:0;175:8:178:10:1;182:16:182:33:0;:37::38;:8::60:1;118:4:185:5;;;;197::262::0;;;;;199:16:199:37;:41::42;:8::76:1;202:37:202:38:0;:27::53:1;203:47:203:57:0;:64::65;:47::66:1;204:45:204:46:0;:29::47:1;:::50;207:16:207:28:0;:32::36;:8::61:1;210:27:210:31:0;:12:::1;:33:216:9:0;213:26:213:27;:16::42:1;:46::57:0;;212:12:215:14:1;216:15:222:9:0;219:26:219:27;:16::42:1;:46::56:0;;218:12:221:14:1;216:15:222:9;224:22:224:23:0;:12::36:1;:40::52:0;;:12:::1;223:8:226:10;230:23:230:24:0;:12::41:1;:55::56:0;:45::73:1;229:8:232:10;234:23:234:24:0;:12::39:1;233:8:236:10;239:23:239:27:0;241::241:24;:12::31:1;:45::46:0;:35::53:1;:56::68:0;;:35:::1;:71::79:0;;:35:::1;:12;240:8:243:10;247:23:247:24:0;:12::41:1;:55::56:0;:45::73:1;246:8:249:10;251:23:251:24:0;:12::31:1;:35::47:0;;:50::58;:35:::1;:12;250:8:253:10;255:23:255:24:0;:12::39:1;:43::45:0;254:8:257:10:1;259:16:259:33:0;:37::38;:16:::1;:8::60;197:4:262:5;;;;;270::319::0;;;;272:16:272:37;:41::42;:8::76:1;275:37:275:38:0;:27::53:1;276:43:276:44:0;:26::45:1;:::48;279:28:279:32:0;:8::54:1;282:50:282:63:0;;:70::71;:50::72:1;283:30:283:44:0;:26::45:1;284::284:36:0;:22::37:1;287:16:287:27:0;:31::49;;:16:::1;:8::75;288:27:288:38:0;:8::66:1;;291:16:291:23:0;:27::28;:16:::1;:32::39:0;:43::44;:32:::1;:16;:8::65;294:29:294:38:0;;:40::53;;:55::63;;:8::94:1;297:25:297:29:0;:39::46;:32::47:1;;:25;:50::64:0;:25:::1;301:23:301:24:0;:12::41:1;:55::56:0;:45::73:1;300:8:303:10;305:23:305:24:0;:12::39:1;304:8:307:10;311:23:311:24:0;:12::31:1;:45::46:0;:35::53:1;:56::60:0;:35:::1;:12;310:8:313:10;316:16:316:33:0;:37::38;:8::72:1;270:4:319:5;;28:0:320:1;;',
    logs: [
      {
        ip: 66,
        line: 103,
        data: [
          'Minted pairs:',
          {
            type: 'int',
            stackIndex: 4,
            ip: 50,
          },
        ],
      },
      {
        ip: 148,
        line: 184,
        data: [
          'Merged pairs:',
          {
            type: 'int',
            stackIndex: 5,
            ip: 134,
          },
        ],
      },
      {
        ip: 233,
        line: 261,
        data: [
          'Redeemed:',
          {
            type: 'int',
            stackIndex: 7,
            ip: 219,
          },
        ],
      },
      {
        ip: 310,
        line: 318,
        data: [
          'Market resolved with outcome:',
          {
            type: 'int',
            stackIndex: 1,
            ip: 284,
          },
        ],
      },
    ],
    requires: [
      {
        ip: 11,
        line: 47,
        message: 'Contract must be first input',
      },
      {
        ip: 19,
        line: 54,
        message: 'Market already resolved',
      },
      {
        ip: 24,
        line: 57,
        message: 'Contract must continue',
      },
      {
        ip: 27,
        line: 61,
        message: 'State must not change',
      },
      {
        ip: 36,
        line: 67,
        message: 'Must deposit BCH',
      },
      {
        ip: 39,
        line: 73,
        message: 'Output 1 must be YES tokens',
      },
      {
        ip: 44,
        line: 77,
        message: 'YES amount must equal deposit',
      },
      {
        ip: 47,
        line: 83,
        message: 'Output 2 must be NO tokens',
      },
      {
        ip: 52,
        line: 87,
        message: 'NO amount must equal deposit',
      },
      {
        ip: 56,
        line: 93,
        message: 'Too many outputs',
      },
      {
        ip: 64,
        line: 97,
        message: 'Change must not have tokens',
      },
      {
        ip: 77,
        line: 120,
        message: 'Contract must be first input',
      },
      {
        ip: 85,
        line: 127,
        message: 'Market already resolved',
      },
      {
        ip: 89,
        line: 130,
        message: 'Input 1 must be YES tokens',
      },
      {
        ip: 95,
        line: 134,
        message: 'Insufficient YES tokens',
      },
      {
        ip: 99,
        line: 140,
        message: 'Input 2 must be NO tokens',
      },
      {
        ip: 105,
        line: 144,
        message: 'Insufficient NO tokens',
      },
      {
        ip: 110,
        line: 150,
        message: 'Contract must continue',
      },
      {
        ip: 113,
        line: 154,
        message: 'State must not change',
      },
      {
        ip: 126,
        line: 161,
        message: 'Incorrect BCH release',
      },
      {
        ip: 131,
        line: 167,
        message: 'BCH must go to token provider',
      },
      {
        ip: 139,
        line: 171,
        message: 'Must release BCH to user',
      },
      {
        ip: 143,
        line: 175,
        message: 'User output must not have tokens',
      },
      {
        ip: 147,
        line: 182,
        message: 'Too many outputs',
      },
      {
        ip: 158,
        line: 199,
        message: 'Contract must be first input',
      },
      {
        ip: 169,
        line: 207,
        message: 'Market not resolved',
      },
      {
        ip: 177,
        line: 212,
        message: 'Must provide winning tokens (YES)',
      },
      {
        ip: 183,
        line: 218,
        message: 'Must provide winning tokens (NO)',
      },
      {
        ip: 190,
        line: 223,
        message: 'Insufficient winning tokens',
      },
      {
        ip: 195,
        line: 229,
        message: 'Contract must continue',
      },
      {
        ip: 198,
        line: 233,
        message: 'State must not change',
      },
      {
        ip: 211,
        line: 240,
        message: 'Incorrect BCH release',
      },
      {
        ip: 216,
        line: 246,
        message: 'BCH must go to token provider',
      },
      {
        ip: 224,
        line: 250,
        message: 'Must release BCH',
      },
      {
        ip: 228,
        line: 254,
        message: 'Winner output must not have tokens',
      },
      {
        ip: 232,
        line: 259,
        message: 'Too many outputs',
      },
      {
        ip: 244,
        line: 272,
        message: 'Contract must be first input',
      },
      {
        ip: 251,
        line: 279,
        message: 'Already resolved',
      },
      {
        ip: 264,
        line: 287,
        message: 'Resolution too early',
      },
      {
        ip: 266,
        line: 288,
        message: 'Block height in future',
      },
      {
        ip: 275,
        line: 291,
        message: 'Invalid outcome',
      },
      {
        ip: 282,
        line: 294,
        message: 'Invalid oracle signature',
      },
      {
        ip: 294,
        line: 300,
        message: 'Contract must continue',
      },
      {
        ip: 297,
        line: 304,
        message: 'Invalid new state',
      },
      {
        ip: 305,
        line: 310,
        message: 'Cannot withdraw during resolution',
      },
      {
        ip: 309,
        line: 316,
        message: 'Only contract output allowed',
      },
    ],
  },
  compiler: {
    name: 'cashc',
    version: '0.12.0',
  },
  updatedAt: '2025-12-09T21:22:44.449Z',
} as const;
