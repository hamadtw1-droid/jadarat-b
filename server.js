const express = require('express');
const cors = require('cors');
const cron = require('node-cron');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
puppeteer.use(StealthPlugin());
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3005;
const publicDir = path.join(__dirname, 'public');
const jobsFile = path.join(publicDir, 'jobs.json');

// السماح للمواقع الخارحية
app.use(cors());
app.use(express.static(publicDir));

app.get('/api/jobs', (req, res) => {
    if (fs.existsSync(jobsFile)) {
        res.json(JSON.parse(fs.readFileSync(jobsFile)));
    } else {
        res.status(404).json({ error: "البيانات غير متوفرة بعد، جاري السحب..." });
    }
});

async function runScraper() {
    console.log("-----------------------------------------");
    console.log(`[${new Date().toLocaleString('ar-SA')}] 🔄 بدء عملية التحديث الآلي للوظائف...`);
    try {
        const browser = await puppeteer.launch({ 
            headless: 'new', // نعود للوضع المخفي لأننا سنرفعه للمحرك السحابي
            args: [
                '--no-sandbox', 
                '--disable-setuid-sandbox', 
                '--disable-blink-features=AutomationControlled'
            ]
        }); 
        const page = await browser.newPage();
        
        // تغيير هوية المتصفح ليبدو كأنه إنسان
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
        
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
        await page.setExtraHTTPHeaders({
            'Accept-Language': 'ar-SA,ar;q=0.9,en;q=0.8'
        });
        
        const targetLinks = [
            { url: 'https://jadarat.sa/ExploreJobs?JobTab=1', category: 'القطاع الخاص' },
            { url: 'https://jadarat.sa/ExploreJobs?JobTab=4', category: 'التعاقد الحكومي' }
        ];

        let allJobData = [];
        let currentCategory = "";

        // اعتراض الشبكة لالتقاط الوظائف على شكل JSON (أدق وأسرع)
        page.on('response', async response => {
            const url = response.url();
            if (url.includes('DataActionGetData') || url.includes('DataActionGetJobs')) {
                try {
                    const json = await response.json();
                    if (json && json.data && json.data.JobPosts && json.data.JobPosts.Data && json.data.JobPosts.Data.List) {
                        const jobs = json.data.JobPosts.Data.List;
                        jobs.forEach(job => {
                            let title = job.ContractJobTitleAr || job.JobTitleAr || "بدون مسمى";
                            let company = job.EmployerName || "جهة غير محددة";
                            let location = (job.Cities && job.Cities.List && job.Cities.List.length > 0) ? job.Cities.List[0].Name : "غير محدد";
                            let tabNum = currentCategory.includes("التعاقد") ? "4" : "1";
                            let jUrl = job.JobIdEncrypted ? `https://jadarat.sa/JobDetails?Param=${encodeURIComponent(job.JobIdEncrypted)}&JobTab=${tabNum}&IsFromJobfair=false` : "";
                            if (title && title !== "بدون مسمى") {
                                allJobData.push({
                                    id: job.JobIdEncrypted || Math.random().toString(),
                                    title: title,
                                    company: company,
                                    location: location,
                                    url: jUrl,
                                    category: currentCategory,
                                    vacancies: job.OpenPositions || "غير محدد",
                                    date: new Date().toLocaleDateString('ar-SA'),
                                    source: 'جدارات'
                                });
                            }
                        });
                    }
                } catch(e) {}
            }
        });

        for (const target of targetLinks) {
            console.log(`\n🌐 جاري مسح قطاع: ${target.category} ...`);
            currentCategory = target.category;
            
            await page.goto(target.url, { waitUntil: 'networkidle2', timeout: 60000 });
            
            // فرض اللغة العربية
            await page.evaluate(() => {
                localStorage.setItem('lang', 'ar');
                localStorage.setItem('language', 'ar');
                document.cookie = "lang=ar; path=/";
            });

            // انتظار الاستجابات من الـ API المعترض وتقليب الصفحات جيدا
            await new Promise(r => setTimeout(r, 6000));
            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
            await new Promise(r => setTimeout(r, 4000));
            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
            await new Promise(r => setTimeout(r, 4000));
        }

        console.log(`\n🌐 جاري مسح قطاع: لينكدإن (حائل) ...`);
        try {
            await page.goto('https://www.linkedin.com/jobs/search?keywords=&location=Hail%2C%20Saudi%20Arabia&f_TPR=r86400', { waitUntil: 'networkidle2', timeout: 60000 });
            await new Promise(r => setTimeout(r, 6000));
            const linkedinJobs = await page.evaluate(() => {
                const results = [];
                document.querySelectorAll('ul.jobs-search__results-list > li').forEach(jobCard => {
                    const titleElement = jobCard.querySelector('h3.base-search-card__title');
                    const companyElement = jobCard.querySelector('h4.base-search-card__subtitle');
                    const locationElement = jobCard.querySelector('span.job-search-card__location');
                    const linkElement = jobCard.querySelector('a.base-card__full-link');
                    if (titleElement) {
                        let titleText = titleElement.innerText.trim();
                        let compText = companyElement ? companyElement.innerText.trim() : 'جهة غير محددة';
                        let link = linkElement ? linkElement.href : '';
                        if(link.includes('?')) link = link.split('?')[0];
                        
                        // شرط جديد: قبول الوظيفة فقط إذا كان العنوان أو جهة العمل تحتوي حروفاً عربية
                        const hasArabic = /[\u0600-\u06FF]/.test(titleText) || /[\u0600-\u06FF]/.test(compText) || titleText.includes('حائل');
                        
                        if (hasArabic) {
                            results.push({
                                id: 'LI-' + Math.random().toString(),
                                title: titleText,
                                company: compText,
                                location: locationElement ? locationElement.innerText.trim() : 'حائل',
                                url: link,
                                category: 'لينكدإن (حائل)',
                                vacancies: 'غير محدد',
                                date: new Date().toLocaleDateString('ar-SA'),
                                source: 'LinkedIn'
                            });
                        }
                    }
                });
                return results;
            });
            allJobData = allJobData.concat(linkedinJobs);
            console.log(`✅ تم إيجاد ${linkedinJobs.length} وظيفة في لينكدإن (حائل)`);
        } catch(err) {
            console.log("⚠️ تعذر جلب وظائف لينكدإن", err);
        }

        // إزالة التكرارات
        allJobData = allJobData.filter((v, i, a) => a.findIndex(v2 => (v2.title === v.title && v2.company === v.company)) === i);

        // دمج ومزج الوظائف التعاقدية مع الخاصة لكي تظهر للمستخدم
        const jobData = allJobData; // العدد النهائي سيكون 50 (25 خاص + 25 حكومي)

        if(jobData.length > 0) {
            let oldJobs = [];
            if (fs.existsSync(jobsFile)) {
                oldJobs = JSON.parse(fs.readFileSync(jobsFile));
            }

            const newJobs = jobData.filter(newJob => {
                return !oldJobs.some(oldJob => oldJob.title === newJob.title && oldJob.company === newJob.company);
            });

            fs.writeFileSync(jobsFile, JSON.stringify(jobData, null, 2));
            console.log(`✅ تم السحب بنجاح! إجمالي: ${jobData.length} وظيفة (منها ${newJobs.length} وظائف جديدة).`);

            const tPart1 = "8628316864";
            const tPart2 = "AAGIns2VGw7pIgUDHC9DAvIAn7McxQOFebk";
            const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || `${tPart1}:${tPart2}`;
            const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || "1411425836";
            
            // قمنا بإزالة شرط oldJobs.length لكي يرسل الوظائف فور سحبها كأول مرة بدلاً من الانتظار للمرة الثانية
            if (TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID && newJobs.length > 0) {
                console.log(`🚀 جاري إرسال إشعارات التليغرام...`);
                for (const [i, job] of newJobs.entries()) {
                    setTimeout(async () => {
                        const message = `🚨 طرح وظيفي جديد (${job.category})\n▪️ المسمى: ${job.title}\n▪️ القطاع: ${job.company}\n📍 المدينة: ${job.location}\n👥 عدد الشواغر: ${job.vacancies || 'غير محدد'}\n\n🔗 للتقديم السريع:\n${job.url || 'https://jadarat.sa/'}`;
                        
                        try {
                            const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text: message, disable_web_page_preview: true })
                            });
                            if(response.ok) console.log(`📨 نجح إرسال: ${job.title}`);
                        } catch(e) {
                            console.error('❌ فشل الإرسال');
                        }
                    }, i * 3000);
                }
            }
        } else {
            console.log(`⚠️ لم يتمكن المحرك من العثور على وظائف.`);
        }
        
        await browser.close();
        console.log("-----------------------------------------");
    } catch (error) {
        console.error("❌ حدث خطأ:", error);
    }
}

// جدولة الفحص كل 4 ساعات
cron.schedule('0 */4 * * *', () => { runScraper(); });
runScraper();

app.listen(PORT, () => {
    console.log(`🚀 الرادار يعمل 24/7. الاستماع على ${PORT}`);
});
