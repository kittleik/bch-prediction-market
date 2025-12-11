export default {
  contractName: 'SimpleToken',
  constructorInputs: [
    {
      name: 'tokenCategory',
      type: 'bytes32',
    },
    {
      name: 'adminPk',
      type: 'pubkey',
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
      name: 'redeem',
      inputs: [
        {
          name: 'redeemAmount',
          type: 'int',
        },
      ],
    },
    {
      name: 'adminWithdraw',
      inputs: [
        {
          name: 'adminSig',
          type: 'sig',
        },
        {
          name: 'amount',
          type: 'int',
        },
      ],
    },
  ],
  bytecode: 'OP_2 OP_PICK OP_0 OP_NUMEQUAL OP_IF OP_INPUTINDEX OP_0 OP_NUMEQUALVERIFY OP_0 OP_UTXOTOKENCATEGORY OP_2DUP OP_SWAP OP_2 OP_CAT OP_EQUALVERIFY OP_0 OP_OUTPUTBYTECODE OP_0 OP_UTXOBYTECODE OP_EQUALVERIFY OP_0 OP_OUTPUTTOKENCATEGORY OP_EQUALVERIFY OP_0 OP_UTXOVALUE OP_0 OP_OUTPUTVALUE OP_SWAP OP_5 OP_PICK OP_ADD OP_GREATERTHANOREQUAL OP_VERIFY OP_1 OP_OUTPUTTOKENCATEGORY OP_EQUALVERIFY OP_1 OP_OUTPUTTOKENAMOUNT OP_3 OP_ROLL OP_NUMEQUALVERIFY OP_TXOUTPUTCOUNT OP_3 OP_LESSTHANOREQUAL OP_VERIFY OP_TXOUTPUTCOUNT OP_3 OP_NUMEQUAL OP_IF OP_2 OP_OUTPUTTOKENCATEGORY OP_0 OP_EQUALVERIFY OP_ENDIF OP_2DROP OP_1 OP_ELSE OP_2 OP_PICK OP_1 OP_NUMEQUAL OP_IF OP_INPUTINDEX OP_0 OP_NUMEQUALVERIFY OP_0 OP_UTXOTOKENCATEGORY OP_2DUP OP_SWAP OP_2 OP_CAT OP_EQUALVERIFY OP_1 OP_UTXOTOKENCATEGORY OP_2 OP_PICK OP_EQUALVERIFY OP_1 OP_UTXOTOKENAMOUNT OP_5 OP_PICK OP_GREATERTHANOREQUAL OP_VERIFY OP_0 OP_OUTPUTBYTECODE OP_0 OP_UTXOBYTECODE OP_EQUALVERIFY OP_0 OP_OUTPUTTOKENCATEGORY OP_EQUALVERIFY OP_0 OP_UTXOVALUE e803 OP_0 OP_OUTPUTVALUE OP_ROT OP_6 OP_PICK OP_SUB OP_2 OP_PICK OP_SUB OP_GREATERTHANOREQUAL OP_VERIFY OP_1 OP_OUTPUTBYTECODE OP_1 OP_UTXOBYTECODE OP_EQUALVERIFY OP_1 OP_OUTPUTVALUE OP_5 OP_PICK OP_ROT OP_SUB OP_GREATERTHANOREQUAL OP_VERIFY OP_1 OP_OUTPUTTOKENCATEGORY OP_0 OP_EQUALVERIFY OP_1 OP_UTXOTOKENAMOUNT OP_4 OP_ROLL OP_SUB OP_DUP OP_0 OP_GREATERTHAN OP_IF OP_TXOUTPUTCOUNT OP_3 OP_GREATERTHANOREQUAL OP_VERIFY OP_2 OP_OUTPUTBYTECODE OP_1 OP_UTXOBYTECODE OP_EQUALVERIFY OP_2 OP_OUTPUTTOKENCATEGORY OP_2 OP_PICK OP_EQUALVERIFY OP_2 OP_OUTPUTTOKENAMOUNT OP_OVER OP_NUMEQUALVERIFY OP_ENDIF OP_TXOUTPUTCOUNT OP_4 OP_LESSTHANOREQUAL OP_VERIFY OP_2DROP OP_2DROP OP_1 OP_ELSE OP_ROT OP_2 OP_NUMEQUALVERIFY OP_ROT OP_ROT OP_CHECKSIGVERIFY OP_INPUTINDEX OP_0 OP_NUMEQUALVERIFY OP_0 OP_UTXOTOKENCATEGORY OP_DUP OP_ROT OP_2 OP_CAT OP_EQUALVERIFY OP_0 OP_OUTPUTBYTECODE OP_0 OP_UTXOBYTECODE OP_EQUALVERIFY OP_0 OP_OUTPUTTOKENCATEGORY OP_EQUALVERIFY OP_0 OP_UTXOVALUE OP_0 OP_OUTPUTVALUE OP_SWAP OP_ROT OP_SUB OP_GREATERTHANOREQUAL OP_ENDIF OP_ENDIF',
  source: 'pragma cashscript ^0.12.0;\n\n/**\n * SimpleToken Contract\n * \n * Demonstrates CashTokens patterns needed for prediction market YES/NO shares:\n * - Minting fungible tokens with a minting NFT\n * - Burning tokens\n * - Covenant enforcement of token categories\n * \n * The contract holds a minting NFT that gives it authority to create new tokens.\n * Users can deposit BCH to mint tokens at a 1:1 ratio.\n * \n * Token Category:\n * The tokenCategory is derived from the genesis transaction\'s txid.\n * We pass it as a constructor parameter after token creation.\n */\ncontract SimpleToken(\n    bytes32 tokenCategory,  // Category ID for our fungible tokens\n    pubkey adminPk          // Admin public key for management functions\n) {\n    /**\n     * Mint new fungible tokens by depositing BCH collateral\n     * Tokens are minted at 1 sat = 1 token ratio\n     * \n     * The contract UTXO must contain the minting NFT (tokenCategory + 0x02)\n     * New tokens go to the depositor\'s address (output 1)\n     */\n    function mint(int depositAmount) {\n        // Verify this contract has the minting NFT\n        require(this.activeInputIndex == 0, "Contract must be first input");\n        \n        // Check that input has the minting NFT\n        bytes inputCategory = tx.inputs[0].tokenCategory;\n        require(inputCategory == tokenCategory + 0x02, "Missing minting NFT");\n        \n        // Output 0: Contract continues with minting NFT and increased BCH balance\n        require(\n            tx.outputs[0].lockingBytecode == tx.inputs[0].lockingBytecode,\n            "Contract must continue"\n        );\n        require(\n            tx.outputs[0].tokenCategory == inputCategory,\n            "Must preserve minting NFT"\n        );\n        \n        // The contract\'s BCH balance should increase by depositAmount\n        int inputValue = tx.inputs[0].value;\n        require(\n            tx.outputs[0].value >= inputValue + depositAmount,\n            "Must deposit BCH"\n        );\n        \n        // Output 1: Minted tokens go to depositor\n        // Amount of tokens minted equals deposit amount (1:1 ratio)\n        require(\n            tx.outputs[1].tokenCategory == tokenCategory,\n            "Wrong token category"\n        );\n        require(\n            tx.outputs[1].tokenAmount == depositAmount,\n            "Token amount must equal deposit"\n        );\n        \n        // Limit outputs to prevent unauthorized minting\n        require(tx.outputs.length <= 3, "Too many outputs");\n        \n        // Output 2 (optional): BCH change for depositor - no tokens allowed\n        if (tx.outputs.length == 3) {\n            require(\n                tx.outputs[2].tokenCategory == 0x,\n                "Change must not have tokens"\n            );\n        }\n        \n        console.log("Minted tokens:", depositAmount);\n    }\n    \n    /**\n     * Redeem tokens for BCH at 1:1 ratio\n     * Tokens are burned (not included in outputs)\n     * BCH is released to the redeemer\n     */\n    function redeem(int redeemAmount) {\n        // Verify this contract has the minting NFT\n        require(this.activeInputIndex == 0, "Contract must be first input");\n        \n        // Check that input has the minting NFT\n        bytes inputCategory = tx.inputs[0].tokenCategory;\n        require(inputCategory == tokenCategory + 0x02, "Missing minting NFT");\n        \n        // Input 1 must contain the tokens being redeemed\n        require(\n            tx.inputs[1].tokenCategory == tokenCategory,\n            "Must provide tokens to redeem"\n        );\n        require(\n            tx.inputs[1].tokenAmount >= redeemAmount,\n            "Insufficient tokens"\n        );\n        \n        // Output 0: Contract continues with minting NFT and reduced BCH balance\n        require(\n            tx.outputs[0].lockingBytecode == tx.inputs[0].lockingBytecode,\n            "Contract must continue"\n        );\n        require(\n            tx.outputs[0].tokenCategory == inputCategory,\n            "Must preserve minting NFT"\n        );\n        \n        // The contract\'s BCH balance should decrease by redeemAmount\n        int inputValue = tx.inputs[0].value;\n        int minerFee = 1000;  // Fixed miner fee\n        require(\n            tx.outputs[0].value >= inputValue - redeemAmount - minerFee,\n            "Incorrect BCH release"\n        );\n        \n        // Output 1: BCH goes to redeemer (from input 1\'s locking bytecode)\n        require(\n            tx.outputs[1].lockingBytecode == tx.inputs[1].lockingBytecode,\n            "BCH must go to token provider"\n        );\n        require(\n            tx.outputs[1].value >= redeemAmount - minerFee,\n            "Must release BCH"\n        );\n        \n        // No tokens in output 1 - they are burned\n        require(\n            tx.outputs[1].tokenCategory == 0x,\n            "Tokens must be burned"\n        );\n        \n        // Handle token change if partial redemption\n        int tokenChange = tx.inputs[1].tokenAmount - redeemAmount;\n        if (tokenChange > 0) {\n            require(tx.outputs.length >= 3, "Need output for token change");\n            require(\n                tx.outputs[2].lockingBytecode == tx.inputs[1].lockingBytecode,\n                "Token change to provider"\n            );\n            require(\n                tx.outputs[2].tokenCategory == tokenCategory,\n                "Wrong token change category"\n            );\n            require(\n                tx.outputs[2].tokenAmount == tokenChange,\n                "Incorrect token change"\n            );\n        }\n        \n        // Limit outputs\n        require(tx.outputs.length <= 4, "Too many outputs");\n        \n        console.log("Redeemed tokens:", redeemAmount);\n    }\n    \n    /**\n     * Admin function to withdraw excess BCH\n     * Can only be called by admin with signature\n     */\n    function adminWithdraw(sig adminSig, int amount) {\n        require(checkSig(adminSig, adminPk), "Invalid admin signature");\n        \n        // Verify this contract has the minting NFT\n        require(this.activeInputIndex == 0, "Contract must be first input");\n        \n        bytes inputCategory = tx.inputs[0].tokenCategory;\n        require(inputCategory == tokenCategory + 0x02, "Missing minting NFT");\n        \n        // Output 0: Contract continues\n        require(\n            tx.outputs[0].lockingBytecode == tx.inputs[0].lockingBytecode,\n            "Contract must continue"\n        );\n        require(\n            tx.outputs[0].tokenCategory == inputCategory,\n            "Must preserve minting NFT"\n        );\n        \n        // BCH can be withdrawn\n        int inputValue = tx.inputs[0].value;\n        require(\n            tx.outputs[0].value >= inputValue - amount,\n            "Withdraw too much"\n        );\n        \n        console.log("Admin withdrew:", amount);\n    }\n}\n\n',
  debug: {
    bytecode: '5279009c63c0009d00ce6e7c527e8800cd00c78800d18800c600cc7c557993a26951d18851d3537a9dc453a169c4539c6352d10088686d51675279519c63c0009d00ce6e7c527e8851ce52798851d05579a26900cd00c78800d18800c602e80300cc7b567994527994a26951cd51c78851cc55797b94a26951d1008851d0547a947600a063c453a26952cd51c78852d152798852d3789d68c454a1696d6d51677b529d7b7badc0009d00ce767b527e8800cd00c78800d18800c600cc7c7b94a26868',
    sourceMap: '29:4:77:5;;;;;31:16:31:37;:41::42;:8::76:1;34:40:34:41:0;:30::56:1;35:16:35:46:0;;:49::53;:33:::1;:8::78;39:23:39:24:0;:12::41:1;:55::56:0;:45::73:1;38:8:41:10;43:23:43:24:0;:12::39:1;42:8:45:10;48:35:48:36:0;:25::43:1;50:23:50:24:0;:12::31:1;:35::45:0;:48::61;;:35:::1;:12;49:8:52:10;57:23:57:24:0;:12::39:1;56:8:59:10;61:23:61:24:0;:12::37:1;:41::54:0;;60:8:63:10:1;66:16:66:33:0;:37::38;:16:::1;:8::60;69:12:69:29:0;:33::34;:12:::1;:36:74:9:0;71:27:71:28;:16::43:1;:47::49:0;70:12:73:14:1;69:36:74:9;29:4:77:5;;;84::158::0;;;;;86:16:86:37;:41::42;:8::76:1;89:40:89:41:0;:30::56:1;90:16:90:46:0;;:49::53;:33:::1;:8::78;94:22:94:23:0;:12::38:1;:42::55:0;;93:8:96:10:1;98:22:98:23:0;:12::36:1;:40::52:0;;:12:::1;97:8:100:10;104:23:104:24:0;:12::41:1;:55::56:0;:45::73:1;103:8:106:10;108:23:108:24:0;:12::39:1;107:8:110:10;113:35:113:36:0;:25::43:1;114:23:114:27:0;116::116:24;:12::31:1;:35::45:0;:48::60;;:35:::1;:63::71:0;;:35:::1;:12;115:8:118:10;122:23:122:24:0;:12::41:1;:55::56:0;:45::73:1;121:8:124:10;126:23:126:24:0;:12::31:1;:35::47:0;;:50::58;:35:::1;:12;125:8:128:10;132:23:132:24:0;:12::39:1;:43::45:0;131:8:134:10:1;137:36:137:37:0;:26::50:1;:53::65:0;;:26:::1;138:12:138:23:0;:26::27;:12:::1;:29:152:9:0;139:20:139:37;:41::42;:20:::1;:12::76;141:27:141:28:0;:16::45:1;:59::60:0;:49::77:1;140:12:143:14;145:27:145:28:0;:16::43:1;:47::60:0;;144:12:147:14:1;149:27:149:28:0;:16::41:1;:45::56:0;148:12:151:14:1;138:29:152:9;155:16:155:33:0;:37::38;:16:::1;:8::60;84:4:158:5;;;;164::191::0;;;165:25:165:33;:35::42;:8::72:1;168:16:168:37:0;:41::42;:8::76:1;170:40:170:41:0;:30::56:1;171:16:171:29:0;:33::46;:49::53;:33:::1;:8::78;175:23:175:24:0;:12::41:1;:55::56:0;:45::73:1;174:8:177:10;179:23:179:24:0;:12::39:1;178:8:181:10;184:35:184:36:0;:25::43:1;186:23:186:24:0;:12::31:1;:35::45:0;:48::54;:35:::1;185:8:188:10;18:0:192:1;',
    logs: [
      {
        ip: 56,
        line: 76,
        data: [
          'Minted tokens:',
          {
            type: 'int',
            stackIndex: 3,
            ip: 40,
          },
        ],
      },
      {
        ip: 156,
        line: 157,
        data: [
          'Redeemed tokens:',
          {
            type: 'int',
            stackIndex: 4,
            ip: 126,
          },
        ],
      },
      {
        ip: 193,
        line: 190,
        data: [
          'Admin withdrew:',
          {
            type: 'int',
            stackIndex: 2,
            ip: 189,
          },
        ],
      },
    ],
    requires: [
      {
        ip: 9,
        line: 31,
        message: 'Contract must be first input',
      },
      {
        ip: 16,
        line: 35,
        message: 'Missing minting NFT',
      },
      {
        ip: 21,
        line: 38,
        message: 'Contract must continue',
      },
      {
        ip: 24,
        line: 42,
        message: 'Must preserve minting NFT',
      },
      {
        ip: 34,
        line: 49,
        message: 'Must deposit BCH',
      },
      {
        ip: 37,
        line: 56,
        message: 'Wrong token category',
      },
      {
        ip: 42,
        line: 60,
        message: 'Token amount must equal deposit',
      },
      {
        ip: 46,
        line: 66,
        message: 'Too many outputs',
      },
      {
        ip: 54,
        line: 70,
        message: 'Change must not have tokens',
      },
      {
        ip: 66,
        line: 86,
        message: 'Contract must be first input',
      },
      {
        ip: 73,
        line: 90,
        message: 'Missing minting NFT',
      },
      {
        ip: 78,
        line: 93,
        message: 'Must provide tokens to redeem',
      },
      {
        ip: 84,
        line: 97,
        message: 'Insufficient tokens',
      },
      {
        ip: 89,
        line: 103,
        message: 'Contract must continue',
      },
      {
        ip: 92,
        line: 107,
        message: 'Must preserve minting NFT',
      },
      {
        ip: 106,
        line: 115,
        message: 'Incorrect BCH release',
      },
      {
        ip: 111,
        line: 121,
        message: 'BCH must go to token provider',
      },
      {
        ip: 119,
        line: 125,
        message: 'Must release BCH',
      },
      {
        ip: 123,
        line: 131,
        message: 'Tokens must be burned',
      },
      {
        ip: 136,
        line: 139,
        message: 'Need output for token change',
      },
      {
        ip: 141,
        line: 140,
        message: 'Token change to provider',
      },
      {
        ip: 146,
        line: 144,
        message: 'Wrong token change category',
      },
      {
        ip: 150,
        line: 148,
        message: 'Incorrect token change',
      },
      {
        ip: 155,
        line: 155,
        message: 'Too many outputs',
      },
      {
        ip: 165,
        line: 165,
        message: 'Invalid admin signature',
      },
      {
        ip: 168,
        line: 168,
        message: 'Contract must be first input',
      },
      {
        ip: 175,
        line: 171,
        message: 'Missing minting NFT',
      },
      {
        ip: 180,
        line: 174,
        message: 'Contract must continue',
      },
      {
        ip: 183,
        line: 178,
        message: 'Must preserve minting NFT',
      },
      {
        ip: 192,
        line: 185,
        message: 'Withdraw too much',
      },
    ],
  },
  compiler: {
    name: 'cashc',
    version: '0.12.0',
  },
  updatedAt: '2025-12-09T21:16:22.637Z',
} as const;
