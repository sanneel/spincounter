# SpinCounter AWS-ზე

რა იქმნება (`spincounter.yaml`), ყველაფერი ფრანკფურტში:

- **ერთი ვებსერვერი** (EC2 `t4g.small`) ფიქსირებული IP მისამართით. გარედან ღიაა მხოლოდ საიტი (80 და 443). SSH არ არის, სერვერზე შესვლა ხდება AWS-ის Session Manager-ით.
- **PostgreSQL** (RDS `db.t4g.micro`), დაშიფრული, ინტერნეტიდან მიუწვდომელი. სარეზერვო ასლი ინახება 14 დღე და ბაზის დაბრუნება ამ დროის ნებისმიერ წამზე შეიძლება.
- **HTTPS სერტიფიკატი** თავისით კეთდება და ახლდება (Caddy).
- **ელფოსტა**, თუ საიტი 3 წუთი არ პასუხობს ან ბაზას ადგილი უთავდება.

ფასი დაახლოებით 35-40 $ თვეში, დღგ-ს გარეშე. ზუსტი ფასი ნახეთ calculator.aws-ზე. `DbStandby=yes` ბაზას მეორე, სათადარიგო ასლს უკეთებს და ბაზის ფასს აორმაგებს.

სერვერი ყოველთვის ერთია: მაგიდები მის მეხსიერებაშია. მეორე სერვერი იმავე ბაზაზე ვერ ჩაირთვება, კოდი უარს ამბობს.

## პირველად გაშვება

1. **ანგარიში.** შექმენით AWS ანგარიში და root მომხმარებელზე ჩართეთ MFA. IAM Identity Center-ში შექმენით თქვენი მომხმარებელი `AdministratorAccess` უფლებით და შემდეგ მხოლოდ ის გამოიყენეთ. Billing → Budgets-ში დააყენეთ თვიური ლიმიტის შეტყობინება.
2. **კომპიუტერი.** დააყენეთ AWS CLI (https://aws.amazon.com/cli/) და შედით: `aws configure sso`. თუ პროფილს სახელი დაარქვით, PowerShell-ში ჯერ გაუშვით `$env:AWS_PROFILE='სახელი'`.
3. **სერვერი და ბაზა** (10-15 წუთი):

   ```powershell
   aws cloudformation deploy --region eu-central-1 --stack-name spincounter --template-file deploy/aws/spincounter.yaml --capabilities CAPABILITY_IAM --parameter-overrides DomainName=www.spincounter.pro AlertEmail=YOUR_EMAIL
   ```

   მოსულ წერილში დაადასტურეთ შეტყობინებები. პირველ გაშვებამდე მოვა წერილი, რომ საიტი არ პასუხობს, ეს ნორმალურია.
   თუ უფასო გეგმის ანგარიში 14 დღის ასლებზე უარს ამბობს, ბოლოში დაამატეთ `BackupDays=1` და ფულის ჩართვამდე გაზარდეთ.
4. **მისამართი.** ნახეთ IP:

   ```powershell
   aws cloudformation describe-stacks --region eu-central-1 --stack-name spincounter --query "Stacks[0].Outputs" --output table
   ```

   დომენის პანელში `A` ჩანაწერები `spincounter.pro` და `www` მიმართეთ `SiteAddress`-ზე.
5. **პარამეტრები.** AWS Console → Systems Manager → Parameter Store → Create parameter. სახელი `/spincounter/ADMIN_STEAMID` (ასე ყველა), ტიპი **SecureString**. იგივე სახელებია, რაც Render-ზე:
   - აუცილებელი: `ADMIN_STEAMID`, `ADMIN_TOTP_SECRET` (`node admin-totp.mjs`).
   - შეტყობინებები: `ALERT_TELEGRAM_BOT_TOKEN`, `ALERT_TELEGRAM_CHAT_ID`.
   - თამაშის სერვერები: `MATCHZY.md`. გადახდები: `NOWPAYMENTS.md`.
   - Render-იდან გადმოტანა: გაუშვით `powershell -ExecutionPolicy Bypass -File deploy\aws\copy-settings.ps1` და, სანამ ელოდება, Render-ში დააჭირეთ Environment → Export → Copy env vars. ჩანს მხოლოდ სახელები. გადახდები და თამაშის სერვერები მხოლოდ `-Live`-ით გადმოდის, როცა დომენი აქ გადმოდის და Render გაჩერებულია.
   - **არ** დაამატოთ `APP_ORIGIN`, `PORT`, `DATABASE_URL`, `DATABASE_PATH`, `TRUST_PROXY`: მათ სერვერი თვითონ აყენებს.
6. **კოდის ატვირთვა.** იტვირთება ბოლო commit:

   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\aws\deploy.ps1
   ```

   გახსენით https://www.spincounter.pro, შედით Steam-ით და შეამოწმეთ `/admin`.

## ნამდვილ ფულამდე

- ბაზა ცარიელი უნდა იყოს. თუ საიტი სატესტო ქულებით ან NOWPayments-ის sandbox-ით გამოსცადეთ, ეს ბაზა ნამდვილი ფულისთვის არ გამოდგება.
- ამიტომ ცდისთვის ცალკე საიტი გააკეთეთ: მე-3 ნაბიჯში `--stack-name spincounter-test` და `DomainName=test.spincounter.pro`, პარამეტრები `/spincounter-test/...`-ში, ატვირთვა `deploy.ps1 -Stack spincounter-test`. მას თავისი სერვერი, ბაზა და ფასი აქვს.
- ცდის დასრულებისას წაშალეთ: RDS-ში მოუხსენით Deletion protection, შემდეგ CloudFormation → Delete.
- NOWPayments-ის whitelist-ში ჩაწერეთ `SiteAddress`.
- ერთხელ სცადეთ ბაზის აღდგენა (ქვემოთ), სანამ მასში ფულია.

## ყოველდღიური

- **განახლება:** უკანა ოფისში "Pause new matches", დაელოდეთ მატჩების დასრულებას, გაუშვით `deploy.ps1`, მოხსენით პაუზა. თუ ახალი ვერსია არ ჩაირთო, ძველი თავისით ბრუნდება.
- **პარამეტრის შეცვლა:** შეცვალეთ Parameter Store-ში და იმავე წესით თავიდან გაუშვით `deploy.ps1`.
- **ჟურნალი:** EC2 → სერვერი → Connect → Session Manager, შემდეგ `sudo journalctl -u spincounter -n 200`.
- **სისტემის განახლებები** კვირაში ერთხელ თავისით დგება. თვეში ერთხელ, პაუზის დროს, გადატვირთეთ სერვერი EC2 → Reboot-ით, რომ ახალი kernel ჩაირთოს.
- **ბაზის მომსახურება** სამშაბათს, 03:30-04:30 UTC. ბაზა შეიძლება ერთი-ორი წუთი გაითიშოს: ამ დროს დასრულებული მატჩის მოგება რიგში დგას და ბაზის დაბრუნებისთანავე იწერება.
- **`spincounter.yaml`-ის შეცვლა:** მე-3 ნაბიჯის ბრძანება თავიდან. ამან შეიძლება ვებსერვერი ახლით შეცვალოს, ამიტომ ისიც პაუზის დროს გაუშვით. ახალი სერვერი ბოლო ვერსიას თვითონ აყენებს, IP და ბაზა იგივე რჩება.

## ბაზის აღდგენა

RDS → ბაზა → Actions → Restore to point in time ქმნის **ახალ** ბაზას, ძველი არ იცვლება. აირჩიეთ იგივე VPC, subnet group და security group. სერვერზე `/etc/spincounter.conf`-ში `DB_HOST` შეცვალეთ ახალი ბაზის მისამართით და გაუშვით `sudo systemctl restart spincounter`. პაროლი იგივეა.
ნამდვილ ფულზე ჯერ პაუზა ჩართეთ: აღდგენის წამის შემდეგ მომხდარი დეპოზიტები და გატანები ახალ ბაზაში არ იქნება და NOWPayments-ის სიასთან ხელით უნდა შემოწმდეს.
