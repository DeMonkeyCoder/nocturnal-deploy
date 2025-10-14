import { Square } from './Square.js';
import { Field, Mina, PrivateKey, AccountUpdate, Poseidon, UInt32, UInt64, Types } from 'o1js';
import { ApproveUpdateOperation, Authentication, EcdsaP256, Secp256r1, SmartWallet } from './SmartWallet.js';
import * as Ox from 'ox';

const useProof = true;

const Local = await Mina.LocalBlockchain({ proofsEnabled: useProof });
Mina.setActiveInstance(Local);

const deployerAndFeePayer = Local.testAccounts[0];
const deployerKey = deployerAndFeePayer.key;
const senderAccount = Local.testAccounts[1];
const senderKey = senderAccount.key;

if(useProof) {
  await Square.compile()
  await SmartWallet.compile()
}

// Create a public/private key pair. The public key is your address and where you deploy the zkApp to
const zkAppPrivateKey = PrivateKey.random();
const zkAppAddress = zkAppPrivateKey.toPublicKey();

// create an instance of Square - and deploy it to zkAppAddress
const zkAppInstance = new Square(zkAppAddress);

const FEE = 1e8;
const PUBLIC_KEY =
  '0x04a51b8817f82793a5a074d35bcb35df81e5922bde7d55b7f86a1aea44070c6572b968500446d30c1de11e634b26c4f266ea88046d7721803499d87cf00fc6abb2';
const PAYLOAD =
  '0x49960de5880e8c687434170f6476605b8fe4aeb9a28632c7995cf3ba831d97631d00000000d34a612126d5355031c831eff1ea01814ec72629f80bbfcff492cd00ff6922de';
const SIGNATURE =
  '0x152a713869251088a965f7f10862311adca771f0016ff03a7ea56122c31fe37a29b17a72a995260425a1eda3f1a0d59a2181805503bf92f2f304e9016243b4fd';
let zkAppKey: Mina.TestPublicKey;

const ownerPublicKey = Ox.PublicKey.fromHex(PUBLIC_KEY);
const owner = Secp256r1.from({
  x: ownerPublicKey.x,
  y: ownerPublicKey.y
});
const ownerHash = Poseidon.hash(Secp256r1.provable.toFields(owner));
let smartWallet: SmartWallet;

const setupSmartWallet = async () => {
  zkAppKey = Local.testAccounts[2];
  smartWallet = new SmartWallet(zkAppKey);
  const deployTx = await Mina.transaction({ sender: deployerAndFeePayer, fee: FEE }, async () => {
    await smartWallet.deploy();
  });
  await deployTx.prove();
  await deployTx.sign([deployerAndFeePayer.key, zkAppKey.key]).send();

  const initTx = await Mina.transaction({ sender: deployerAndFeePayer, fee: FEE }, async () => {
    await smartWallet.initialize(ownerHash);
  });
  await initTx.prove();
  await initTx.sign([deployerAndFeePayer.key]).send();
}

const deploySquare = async () => {
  const deployTxn = await Mina.transaction(deployerAndFeePayer, async () => {
    // 1 Mina fee is required to create a new account for the zkApp
    // This line means the deployer account will pay the fee for any account created in this transaction
    AccountUpdate.fundNewAccount(deployerAndFeePayer);
    await zkAppInstance.deploy();
  });
  await deployTxn.sign([deployerKey, zkAppPrivateKey]).send();
}

const sendNormalSquareTx = async () => {
  const txn1 = await Mina.transaction(senderAccount, async () => {
    await zkAppInstance.update(Field(9));
  });
  await txn1.prove();
  await txn1.sign([senderKey]).send();

  const num1 = zkAppInstance.num.get();
  console.log('state after txn1:', num1.toString());
}

const sendAU = async() => {
  const txToProve = await Mina.transaction(undefined, async () => {
    await zkAppInstance.update(Field(9));
  })
  const txWithAUs = await txToProve.prove();
  for (const AU of txWithAUs.transaction.accountUpdates) {
    const now = Mina.getNetworkState().globalSlotSinceGenesis;
    const operation = new ApproveUpdateOperation({
      update: AU,
      nonce: Mina.getAccount(zkAppKey).nonce,
      expirySlot: now.add(UInt32.from(20)),
    });
    const msgHashHex = Ox.Hash.sha256(PAYLOAD);
    const payload = Secp256r1.Scalar.from(Ox.Bytes.toBigInt(Ox.Bytes.fromHex(msgHashHex)));
    const signature = EcdsaP256.from(Ox.Signature.fromHex(SIGNATURE));
    const authentication = new Authentication({
      payload,
      signature,
      publicKey: owner
    });
    const txn2 = await Mina.transaction({ sender: deployerAndFeePayer, fee: FEE }, async () => {
      await smartWallet.validateAndApproveUpdate(authentication, operation);
    });
    await txn2.prove();
    const txState = await txn2.sign([deployerAndFeePayer.key]).send();
    await txState.wait();
  }
  const num2 = zkAppInstance.num.get();
  console.log('state after txn2:', num2.toString());
}

await setupSmartWallet();
await deploySquare()
// get the initial state of Square after deployment
const num0 = zkAppInstance.num.get();
console.log('state after init:', num0.toString());
// await sendNormalSquareTx()
await sendAU()