import express from "express";
import puppeteer from "puppeteer-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import { UAParser } from 'ua-parser-js';
import { fileURLToPath } from "url";
import { dirname, join } from "path";

// تفعيل وضع التخفّي
puppeteer.use(StealthPlugin());

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// استخدام متغيرات البيئة من Vercel (مطلوبة)
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

// التحقق من وجود المتغيرات المطلوبة
if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
  console.error("❌ Missing required environment variables:");
  console.error("   - TELEGRAM_BOT_TOKEN");
  console.error("   - TELEGRAM_CHAT_ID");
  console.error("Please set them in Vercel environment variables");
  // لا نوقف السيرفر على Vercel، لكن نعطل إشعارات التليجرام فقط
  console.error("Telegram notifications will be disabled");
}

app.use(express.json());
app.use(express.static(join(__dirname, "public")));

// تخزين للزيارات السابقة (مدى الحياة)
const visitorCache = new Map();

const sites = {
  yorurl: {
    baseUrl: "https://go.yorurl.com/",
    referer: "https://how2guidess.com/",
  },
  linkjust: {
    baseUrl: "https://linkjust.com/",
    referer: "https://yjiur.xyz/",
  },
  shr2link: {
    baseUrl: "https://shr2.link/",
    referer: "https://bigcarinsurance.com/",
  },
  just2earn: {
    baseUrl: "https://go.just2earn.com/",
    referer: "https://mahitiportal.in/",
  },
  "nitro-link": {
    baseUrl: "https://nitro-link.com/",
    referer: "https://finestart.online/",
  },
};

// دالة تحسين معلومات OS و Browser باستخدام ua-parser-js
function getEnhancedSystemInfo(userAgent) {
  const parser = new UAParser(userAgent);
  const result = parser.getResult();
  
  // تحسين معلومات نظام التشغيل
  let osInfo = 'Unknown OS';
  if (result.os.name) {
    osInfo = result.os.name;
    if (result.os.version) {
      osInfo += ` ${result.os.version}`;
    }
    
    // تحسين الأسماء
    osInfo = osInfo
      .replace('Mac OS', 'macOS')
      .replace('Windows', 'Windows')
      .replace('iOS', 'iOS')
      .replace('Android', 'Android')
      .replace('Linux', 'Linux')
      .replace('Chrome OS', 'ChromeOS');
  }
  
  // تحسين معلومات المتصفح
  let browserInfo = 'Unknown Browser';
  if (result.browser.name) {
    browserInfo = result.browser.name;
    if (result.browser.version) {
      // أخذ الجزء الرئيسي من الإصدار فقط (أول جزئين)
      const versionParts = result.browser.version.split('.').slice(0, 2);
      browserInfo += ` ${versionParts.join('.')}`;
    }
    
    // تحسين أسماء المتصفحات
    browserInfo = browserInfo
      .replace('Chrome', 'Chrome')
      .replace('Firefox', 'Firefox')
      .replace('Safari', 'Safari')
      .replace('Edge', 'Edge')
      .replace('Opera', 'Opera')
      .replace('Samsung Browser', 'Samsung Internet')
      .replace('UCBrowser', 'UC Browser');
  }
  
  return {
    os: osInfo,
    browser: browserInfo
  };
}

// دالة إرسال إشعار التليجرام
async function sendTelegramNotification(message) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    return false;
  }

  try {
    const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
    
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: message,
        parse_mode: "HTML"
      })
    });

    const result = await response.json();
    return result.ok;
  } catch (error) {
    console.error("Telegram notification error:", error);
    return false;
  }
}

// دالة التحقق من الزائر الجديد
function isNewVisitor(ip, userAgent) {
  const visitorKey = `${ip}-${userAgent}`;
  
  if (visitorCache.has(visitorKey)) {
    return false;  // زائر متكرر
  }
  
  // إضافة زائر جديد مدى الحياة
  visitorCache.set(visitorKey, Date.now());
  return true;  // زائر جديد
}

// دالة الحصول على الموقع الجغرافي من IP
async function getGeoLocation(ip) {
  // تجاهل IPs المحلية
  if (ip === '127.0.0.1' || ip === 'localhost' || ip.startsWith('192.168.') || ip.startsWith('10.') || ip.startsWith('172.')) {
    return {
      country: 'Local',
      region: 'Local Network',
      city: 'Local',
      isp: 'Local',
      timezone: 'Local'
    };
  }

  try {
    const response = await fetch(`http://ip-api.com/json/${ip}?fields=status,message,country,countryCode,region,regionName,city,zip,lat,lon,timezone,isp,org,as,query`);
    const data = await response.json();
    
    if (data.status === 'success') {
      return {
        country: data.country || 'Unknown',
        region: data.regionName || 'Unknown',
        city: data.city || 'Unknown',
        isp: data.isp || 'Unknown',
        timezone: data.timezone || 'Unknown',
        coordinates: data.lat && data.lon ? `${data.lat}, ${data.lon}` : 'Unknown'
      };
    }
  } catch (error) {
    // لا نطبع أي شيء في حالة الخطأ
  }

  return {
    country: 'Unknown',
    region: 'Unknown',
    city: 'Unknown',
    isp: 'Unknown',
    timezone: 'Unknown'
  };
}

// دالة استخراج معلومات الزائر مع الموقع الجغرافي
async function getVisitorInfo(req) {
  try {
    const ip = req.headers['x-forwarded-for'] || 
               req.headers['x-real-ip'] || 
               req.connection.remoteAddress || 
               req.socket.remoteAddress ||
               'Unknown IP';

    // تنظيف عنوان IP
    const cleanIp = ip.toString().replace(/::ffff:/, '').replace(/^::1$/, '127.0.0.1').split(',')[0].trim();

    const userAgent = req.headers['user-agent'] || 'Unknown User Agent';
    
    // استخدام ua-parser-js لاستخراج معلومات دقيقة
    const systemInfo = getEnhancedSystemInfo(userAgent);

    // الحصول على الموقع الجغرافي
    const geoInfo = await getGeoLocation(cleanIp);
    
    return {
      ip: cleanIp,
      userAgent,
      os: systemInfo.os,
      browser: systemInfo.browser,
      country: geoInfo.country,
      region: geoInfo.region,
      city: geoInfo.city,
      isp: geoInfo.isp,
      timezone: geoInfo.timezone,
      timestamp: new Date().toLocaleString('en-US', { timeZone: 'UTC' }),
      isNew: isNewVisitor(cleanIp, userAgent)
    };
  } catch (error) {
    return {
      ip: 'Unknown',
      userAgent: 'Unknown',
      os: 'Unknown OS',
      browser: 'Unknown Browser',
      country: 'Unknown',
      region: 'Unknown',
      city: 'Unknown',
      isp: 'Unknown',
      timezone: 'Unknown',
      timestamp: new Date().toLocaleString('en-US', { timeZone: 'UTC' }),
      isNew: true
    };
  }
}

// نقطة النهاية لتتبع الزيارات
app.post("/api/visit", async (req, res) => {
  try {
    const visitorInfo = await getVisitorInfo(req);
    
    // إرسال إشعار فقط للزوار الجدد
    if (visitorInfo.isNew && TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) {
      // إنشاء رسالة التليجرام
      const message = `
🆕 <b>New Visitor</b>

📍 <b>IP:</b> <code>${visitorInfo.ip}</code>
🏴 <b>Country:</b> ${visitorInfo.country}
🏙️ <b>Region:</b> ${visitorInfo.region}
🏢 <b>City:</b> ${visitorInfo.city}
🌐 <b>ISP:</b> ${visitorInfo.isp}
🕒 <b>Timezone:</b> ${visitorInfo.timezone}

🖥️ <b>OS:</b> ${visitorInfo.os}
🌐 <b>Browser:</b> ${visitorInfo.browser}
🕒 <b>Time:</b> ${visitorInfo.timestamp}

📊 <b>User Agent:</b>
<code>${visitorInfo.userAgent}</code>
      `.trim();

      // إرسال الإشعار (بدون انتظار)
      sendTelegramNotification(message).catch(console.error);
    }

    res.json({ 
      success: true, 
      message: "Visit logged", 
      isNew: visitorInfo.isNew,
      telegramEnabled: !!(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID)
    });
  } catch (error) {
    console.error("Visit tracking error:", error);
    res.status(500).json({ success: false, error: "Tracking failed" });
  }
});

// نقطة النهاية لعمليات الـ Bypass (بدون إرسال إشعارات)
app.post("/api/bypass", async (req, res) => {
  const { site, urlPath } = req.body;

  if (!site || !urlPath)
    return res.status(400).json({ success: false, error: "Required parameters are missing" });

  const info = sites[site];
  if (!info)
    return res.status(400).json({ success: false, error: "This website is not currently supported" });

  const cleanPath = urlPath.replace(/^https?:\/\/[^\/]+\//, "").replace(/^\//, "");
  const fullUrl = info.baseUrl + cleanPath;

  try {
    const result = await extractDownloadLink(fullUrl, info.referer, site);

    if (result) {
      return res.json({ 
        success: true, 
        downloadUrl: result, 
        originalUrl: fullUrl,
        message: "Link bypassed successfully!"
      });
    }

    return res.status(404).json({ 
      success: false, 
      error: "Download link not found - please try again" 
    });

  } catch (error) {
    console.error("Bypass error:", error);
    return res.status(500).json({ 
      success: false, 
      error: "Service temporarily unavailable" 
    });
  }
});

// دالة استخراج رابط التحميل
async function extractDownloadLink(fullUrl, referer, site) {
  let browser;
  try {
    const browserOptions = {
      headless: "new",
      defaultViewport: null,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-web-security",
        "--disable-features=IsolateOrigins,site-per-process",
        "--window-size=1366,768",
        "--disable-dev-shm-usage",
        "--disable-accelerated-2d-canvas",
        "--no-first-run",
        "--no-zygote",
        "--disable-gpu"
      ],
    };

    // إذا كان يعمل على Vercel، استخدم إعدادات خاصة
    if (process.env.VERCEL) {
      browserOptions.executablePath = process.env.CHROME_PATH || '/usr/bin/chromium-browser';
      browserOptions.args.push('--single-process');
    }

    browser = await puppeteer.launch(browserOptions);

    const page = await browser.newPage();

    // User Agent عشوائي
    const userAgents = [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36"
    ];
    
    await page.setUserAgent(userAgents[Math.floor(Math.random() * userAgents.length)]);
    await page.setExtraHTTPHeaders({ 
      Referer: referer,
      'Accept-Language': 'en-US,en;q=0.9'
    });

    // إزالة webdriver و fingerprints
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => undefined });
      Object.defineProperty(navigator, "languages", { get: () => ["en-US", "en"] });
      Object.defineProperty(navigator, "plugins", { get: () => [1, 2, 3, 4, 5] });
      window.chrome = { runtime: {} };
    });

    await page.goto(fullUrl, {
      waitUntil: "networkidle2",
      timeout: 30000,
    });

    await page.waitForTimeout(6000);

    let downloadUrl = await page.evaluate(() => {
      // البحث في جميع العناصر المحتملة
      const selectors = [
        'a[href*="download"]',
        'button:contains("Get Link")',
        'button:contains("Download")',
        'button:contains("Continue")',
        'button:contains("Proceed")',
        'div[onclick*="window.open"]',
        'span[onclick*="location.href"]'
      ];

      for (let selector of selectors) {
        try {
          const elements = document.querySelectorAll(selector);
          for (let element of elements) {
            const text = element.textContent?.trim().toLowerCase();
            if (text && (text.includes('get link') || text.includes('download') || text.includes('continue') || text.includes('proceed'))) {
              if (element.href) return element.href;
              
              const onclick = element.getAttribute('onclick');
              if (onclick) {
                const urlMatch = onclick.match(/(window\.open|location\.href|window\.location)\s*\(\s*['"]([^'"]+)['"]/);
                if (urlMatch && urlMatch[2]) return urlMatch[2];
              }
            }
          }
        } catch (e) {}
      }
      return null;
    });

    // إذا لم يجد الرابط في المحاولة الأولى، يجرب مرة ثانية
    if (!downloadUrl) {
      await page.waitForTimeout(6000);
      
      downloadUrl = await page.evaluate(() => {
        const elements = document.querySelectorAll('button, a, div, span');
        
        for (let element of elements) {
          const text = element.textContent?.trim().toLowerCase();
          if (!text) continue;

          if (text.includes('get link') || text.includes('getlink') || 
              text.includes('download') || text.includes('continue') || 
              text.includes('proceed') || text.includes('skip')) {
            
            // محاولة الحصول على الرابط من href
            if (element.href && element.href.startsWith('http')) {
              return element.href;
            }
            
            // محاولة الحصول على الرابط من onclick
            const onclick = element.getAttribute('onclick');
            if (onclick) {
              const urlPatterns = [
                /window\.open\s*\(\s*['"]([^'"]+)['"]/,
                /location\.href\s*=\s*['"]([^'"]+)['"]/,
                /window\.location\s*=\s*['"]([^'"]+)['"]/,
                /window\.location\.href\s*=\s*['"]([^'"]+)['"]/
              ];
              
              for (let pattern of urlPatterns) {
                const match = onclick.match(pattern);
                if (match && match[1]) return match[1];
              }
            }
            
            // البحث في data attributes
            const dataAttrs = ['data-href', 'data-url', 'data-link', 'data-target'];
            for (let attr of dataAttrs) {
              const dataUrl = element.getAttribute(attr);
              if (dataUrl && dataUrl.startsWith('http')) return dataUrl;
            }
          }
        }
        return null;
      });
    }

    return downloadUrl;
  } catch (err) {
    console.error("Puppeteer error:", err);
    return null;
  } finally {
    if (browser) await browser.close();
  }
}

// نقطة النهاية للصحة
app.get("/health", (req, res) => {
  res.json({ 
    status: "OK", 
    timestamp: new Date().toISOString(),
    telegram: !!(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID)
  });
});

// خدمة الملفات الثابتة
app.get("/", (req, res) => {
  res.sendFile(join(__dirname, "public", "index.html"));
});

// معالجة جميع المسارات غير المعروفة
app.use((req, res) => {
  res.status(404).json({ success: false, error: "Endpoint not found" });
});

// معالجة الأخطاء العامة
app.use((error, req, res, next) => {
  console.error("Server error:", error);
  res.status(500).json({ success: false, error: "Internal server error" });
});

// بدء السيرفر
app.listen(PORT, () => {
  console.log(`🚀 Server started on port ${PORT}`);
  console.log(`📧 Telegram notifications: ${TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID ? 'ENABLED' : 'DISABLED'}`);
  console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
});

export default app;