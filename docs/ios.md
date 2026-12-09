# The iPhone app

The app lives in `mobile/`. It's built with [Expo](https://expo.dev) (React Native), so it's
real native iOS, written in TypeScript like the server. It doesn't hold any league data or
passwords in its code. It talks to your server, and keeps the server address and your
`APP_PASSWORD` in the iPhone's keychain.

## Screens

- **Home:** record, rank, FAAB, this week's score, a lineup check with a one-tap fix, and
  shortcuts.
- **My Team:** roster with projections, and the best lineup with the moves to make.
- **Rankings:** weekly QB/RB/WR/TE rankings for your scoring, all players or free agents only.
- **Waivers:** who beats your roster, who to drop, a suggested FAAB bid, and Claim.
- **Ask:** chat with the assistant.
- **Who do I start?:** pick 2 to 4 players and see them ranked.
- **Trade analyzer:** build a trade, see a verdict and how even it is, or browse trade ideas.
- **Settings:** server, league switcher, Connect Yahoo.

Every move (claim, trade offer, lineup change) shows a Confirm card with what exactly will
happen and a 10-minute countdown. Nothing is sent until you tap Confirm.

## Try it on your phone today (free, about 10 minutes)

You need a Mac or PC with Node 22, and your server running (see `docs/hosting.md`).

1. Install **Expo Go** from the App Store on your iPhone.
2. On your computer:
   ```bash
   cd mobile
   npm install
   npx expo start
   ```
3. Scan the QR code with the iPhone camera. The app opens in Expo Go.
4. In the app, tap the gear, enter your server address and app password, and tap
   **Save and test**.

## Put it on your phone as a real app

This needs an [Apple Developer account](https://developer.apple.com/programs/) ($99 a year) and
a free [Expo account](https://expo.dev/signup).

1. In `mobile/app.json`, change `ios.bundleIdentifier` from `com.example.fantasyassistant` to
   something of your own, like `com.yourname.fantasyassistant`.
2. On your Mac:
   ```bash
   npm install -g eas-cli
   cd mobile
   eas login
   eas build:configure        # say yes to iOS
   eas build -p ios --profile preview
   ```
   EAS asks to sign in to your Apple account and makes the certificates for you. The build runs
   on Expo's servers, so you don't need Xcode for this.
3. When it finishes, open the link it prints on your iPhone to install it. (For the preview
   profile, EAS first has you register your phone; it walks you through it.)

To share it through TestFlight or the App Store instead, run `eas build -p ios --profile production`
and then `eas submit -p ios`. App Store review can take a few days.

## Building in Xcode instead

```bash
cd mobile
npx expo prebuild -p ios
open ios/*.xcworkspace
```

Then pick your team under Signing & Capabilities and press Run with your iPhone plugged in.

## Checks

```bash
cd mobile
npm run typecheck
```
