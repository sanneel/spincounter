// Loaded before server.mjs on the AWS server (node --import). Puts the settings from Parameter Store
// (/STACK/NAME, the stack is usually spincounter) and the database login into the environment, so no secret is in a file on the server.
import {execFileSync} from 'node:child_process';
import {isMainThread} from 'node:worker_threads';

export function settings({parameters,login,domain,dbHost}){
 const out={};
 for(const p of parameters){
  const name=p.Name.split('/').at(-1);
  if(!/^[A-Z][A-Z0-9_]*$/.test(name))throw new Error('Not a setting name in Parameter Store: '+p.Name);
  out[name]=p.Value.trim();
 }
 // what this server decides itself
 return {...out,APP_ORIGIN:'https://'+domain,TRUST_PROXY:'yes',LISTEN_HOST:'127.0.0.1',PORT:'3000',
  DATABASE_URL:`postgres://${encodeURIComponent(login.username)}:${encodeURIComponent(login.password)}@${dbHost}:5432/spincounter`,DATABASE_CA:'/etc/spincounter-db-ca.pem'};
}

if(isMainThread&&process.env.DB_SECRET){
 const aws=(...args)=>JSON.parse(execFileSync('aws',[...args,'--output','json'],{encoding:'utf8',timeout:60e3}));
 const {STACK,DB_SECRET,DB_HOST,DOMAIN}=process.env;
 Object.assign(process.env,settings({
  parameters:aws('ssm','get-parameters-by-path','--path','/'+STACK,'--with-decryption').Parameters,
  login:JSON.parse(aws('secretsmanager','get-secret-value','--secret-id',DB_SECRET).SecretString),
  domain:DOMAIN,dbHost:DB_HOST}));
}
