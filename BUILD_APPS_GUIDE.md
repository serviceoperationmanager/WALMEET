# WALMEET — Windows `.exe` ও Android `.apk` তৈরি করার গাইড

## ১. Windows Desktop App (`.exe`)
এই প্রজেক্টে **Electron** সেটআপ করা হয়েছে।
- **ডাইরেক্ট চালু করতে:**
  ```powershell
  npm run desktop
  ```
- **পোর্টেবল `WALMEET.exe` বানাতে:**
  ```powershell
  npm run build:win
  ```
  তৈরি হওয়া ফাইলটি পাবেন: `dist\WALMEET.exe`

## ২. Android App (`.apk`)
আপনার কম্পিউটারে **Java (JDK)** ও **Android SDK** ইনস্টল না থাকায় সবচেয়ে সহজ ও ফ্রি উপায়:
1. প্রথমে প্রজেক্টটি **GitHub** → **Render.com** (ফ্রি) এ ডিপ্লয় করে একটি `https://walmeet.onrender.com` লিঙ্ক নিন।
2. **[PWABuilder.com](https://www.pwabuilder.com/)** সাইটে গিয়ে সেই `https://...` লিঙ্কটি বসান।
3. **Package for stores → Android → Generate Package** ক্লিক করলেই সাথে সাথে আপনার ফোনের জন্য **`.apk`** ফাইল ডাউনলোড হয়ে যাবে!
4. `manifest.json` এবং `sw.js` (Service Worker) ইতিমধ্যেই যুক্ত করা আছে।
