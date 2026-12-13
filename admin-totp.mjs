// Makes the back-office authenticator key. Run on your own computer:
//   node admin-totp.mjs            a new key
//   node admin-totp.mjs KEY        the current code for a key, to check your phone shows the same
// Put the key in the authenticator app and in Render as ADMIN_TOTP_SECRET. Nowhere else:
// not in a file, not in git, not in a chat.
import {newSecret,parseSecret,codeAt,counterAt,otpauthUri} from './totp.mjs';

const given=process.argv[2];
if(given){
 const key=parseSecret(given);
 console.log('Code now: '+codeAt(key,counterAt(Date.now()))+' (changes every 30 seconds)');
}else{
 const secret=newSecret();
 console.log(`
Back-office key (shown once, not saved anywhere):

  ${secret}

1. In your authenticator app choose "Enter a setup key" and type the key above
   (account: SpinCounter back office, type: time based).
   A password manager with codes (1Password, Bitwarden) also takes this link:
   ${otpauthUri(secret)}
   Never paste the key or the link into a website, for example to make a QR code.
2. In the Render dashboard, set the secret environment variable ADMIN_TOTP_SECRET to the key.
3. Check: node admin-totp.mjs <key> prints the same code your app shows.

Keep a copy of the key somewhere safe and offline (a password manager): if you lose the
phone, it is the only way back into the back office.
`);
}
