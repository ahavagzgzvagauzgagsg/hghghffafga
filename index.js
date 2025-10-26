const { Telegraf, Markup } = require('telegraf');
const axios = require('axios');
const fs = require('fs-extra');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const ytdl = require('ytdl-core');
const FormData = require('form-data');

// توكن البوت
const BOT_TOKEN = '7808177610:AAFrgR4l9Nm4K7sKTwUiqJJN5hnRNmxmdDQ';
const bot = new Telegraf(BOT_TOKEN);

// مفاتيح API من NewsData.io
const NEWS_API_KEYS = [
    "pub_adee1dbcf5f74b6e82811282561b86cf",
    "pub_8dd8c48f983340f68baf8d9a8af73158",
    "pub_00dba63d52af451f8962ff44b2577f67"
];

let currentKeyIndex = 0;
const newsAttempts = new Map();

// متغيرات تخزين بيانات الإيميل
const userEmails = new Map();
const userLastMsgIds = new Map();

// دالة الحصول على المفتاح التالي
function getNextApiKey() {
    const key = NEWS_API_KEYS[currentKeyIndex];
    currentKeyIndex = (currentKeyIndex + 1) % NEWS_API_KEYS.length;
    return key;
}

// دالة جلب الأخبار
async function fetchNews() {
    for (let attempt = 0; attempt < NEWS_API_KEYS.length; attempt++) {
        const apiKey = getNextApiKey();
        const url = `https://newsdata.io/api/1/news?apikey=${apiKey}&country=eg,sa&language=ar`;
        
        try {
            const response = await axios.get(url, { timeout: 15000 });
            if (response.status === 200) {
                const data = response.data;
                if (data.status === 'success' && data.results) {
                    return data;
                }
            } else if ([402, 403, 429].includes(response.status)) {
                console.log(`خطأ في المفتاح ${apiKey}: ${response.status}`);
                continue;
            }
        } catch (error) {
            console.log(`حدث خطأ: ${error.message}`);
        }
    }
    return null;
}

// دالة التحقق من محاولات الأخبار
function checkNewsAttempts(userId) {
    const today = new Date().toISOString().split('T')[0];
    
    if (!newsAttempts.has(userId)) {
        newsAttempts.set(userId, { date: today, count: 3 });
        return true;
    }
    
    const userData = newsAttempts.get(userId);
    
    if (userData.date !== today) {
        userData.date = today;
        userData.count = 3;
        return true;
    }
    
    if (userData.count > 0) {
        userData.count--;
        return true;
    }
    
    return false;
}

// خدمات اختصار الروابط
async function shortenWith0x0(url) {
    try {
        const formData = new FormData();
        formData.append('url', url);
        
        const response = await axios.post('https://0x0.st', formData, {
            headers: formData.getHeaders()
        });
        
        if (response.status === 200) {
            return response.data.trim();
        }
    } catch (error) {
        console.log('خطأ في 0x0:', error.message);
    }
    return null;
}

async function shortenWithDagd(url) {
    try {
        const response = await axios.post('https://da.gd/s', `url=${encodeURIComponent(url)}`, {
            headers: { 
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            }
        });
        
        if (response.status === 200) {
            return response.data.trim();
        }
    } catch (error) {
        console.log('خطأ في da.gd:', error.message);
    }
    return null;
}

async function shortenWithTinyurl(url) {
    try {
        const response = await axios.get(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(url)}`, {
            timeout: 10000
        });
        if (response.status === 200) {
            return response.data.trim();
        }
    } catch (error) {
        console.log('خطأ في tinyurl:', error.message);
    }
    return null;
}

async function shortenLink(url) {
    const services = [
        shortenWith0x0,
        shortenWithDagd,
        shortenWithTinyurl
    ];
    
    for (const service of services) {
        try {
            const shortUrl = await service(url);
            if (shortUrl && shortUrl.startsWith('http')) {
                return shortUrl;
            }
        } catch (error) {
            continue;
        }
    }
    return null;
}

// دالة إنشاء إيميل مؤقت
async function generateRandomEmail() {
    const username = crypto.randomBytes(5).toString('hex');
    
    try {
        const domainsResponse = await axios.get("https://api.mail.tm/domains", { timeout: 10000 });
        const domain = domainsResponse.data["hydra:member"][0].domain;
        const email = `${username}@${domain}`;
        
        const password = crypto.randomBytes(8).toString('hex');
        
        const regResponse = await axios.post("https://api.mail.tm/accounts", {
            address: email,
            password: password
        });
        
        if (regResponse.status !== 201) {
            return null;
        }
        
        const loginResponse = await axios.post("https://api.mail.tm/token", {
            address: email,
            password: password
        });
        
        if (loginResponse.status !== 200) {
            return null;
        }
        
        const token = loginResponse.data.token;
        return { email, token };
        
    } catch (error) {
        console.log('خطأ في إنشاء الإيميل:', error.message);
        return null;
    }
}

// دالة جلب الرسائل
async function fetchEmailMessages(token) {
    try {
        const response = await axios.get("https://api.mail.tm/messages", {
            headers: { Authorization: `Bearer ${token}` },
            timeout: 10000
        });
        
        if (response.status === 200) {
            return response.data["hydra:member"] || [];
        }
    } catch (error) {
        console.log('خطأ في جلب الرسائل:', error.message);
    }
    return [];
}

// دالة جلب محتوى الرسالة
async function fetchMessageContent(msgId, token) {
    try {
        const response = await axios.get(`https://api.mail.tm/messages/${msgId}`, {
            headers: { Authorization: `Bearer ${token}` },
            timeout: 10000
        });
        
        if (response.status === 200) {
            return response.data;
        }
    } catch (error) {
        console.log('خطأ في جلب محتوى الرسالة:', error.message);
    }
    return null;
}

// دالة مراقبة الإيميل
async function watchEmail(userId) {
    while (userEmails.has(userId)) {
        try {
            const { email, token } = userEmails.get(userId);
            const messages = await fetchEmailMessages(token);
            const knownIds = userLastMsgIds.get(userId) || [];
            const newMessages = messages.filter(msg => !knownIds.includes(msg.id));
            
            if (newMessages.length === 0) {
                await new Promise(resolve => setTimeout(resolve, 10000));
                continue;
            }
            
            for (const msg of newMessages) {
                const content = await fetchMessageContent(msg.id, token);
                if (content) {
                    const sender = content.from?.address || "مجهول";
                    const subject = content.subject || "بدون عنوان";
                    let body = content.text || content.html || "لا يوجد محتوى";
                    
                    if (body.length > 1000) {
                        body = body.substring(0, 1000) + '...';
                    }
                    
                    const text = `📬 *رسالة جديدة*\n\n👤 *من:* ${sender}\n📝 *العنوان:* ${subject}\n📩 *المحتوى:*\n${body}`;
                    
                    try {
                        await bot.telegram.sendMessage(userId, text, { parse_mode: 'Markdown' });
                    } catch (error) {
                        console.log(`خطأ في إرسال الرسالة: ${error.message}`);
                    }
                }
                
                if (!userLastMsgIds.has(userId)) {
                    userLastMsgIds.set(userId, []);
                }
                userLastMsgIds.get(userId).push(msg.id);
            }
            
            await new Promise(resolve => setTimeout(resolve, 10000));
        } catch (error) {
            console.log('خطأ في مراقبة الإيميل:', error.message);
            await new Promise(resolve => setTimeout(resolve, 10000));
        }
    }
}

// دالة تحميل الفيديوهات - نسخة مبسطة
async function downloadMedia(url, mediaType) {
    return new Promise(async (resolve) => {
        try {
            if (!ytdl.validateURL(url)) {
                resolve({ filename: null, title: null });
                return;
            }

            const info = await ytdl.getInfo(url);
            const title = info.videoDetails.title || 'فيديو';
            const safeTitle = title.replace(/[^a-zA-Z0-9_\u0600-\u06FF]/g, '_');
            
            const tempDir = os.tmpdir();
            const filename = path.join(tempDir, `${safeTitle}_${Date.now()}.mp4`);
            
            const video = ytdl(url, {
                quality: mediaType === 'video' ? 'highest' : 'lowest',
                filter: mediaType === 'audio' ? 'audioonly' : 'videoandaudio'
            });
            
            const writeStream = fs.createWriteStream(filename);
            
            video.pipe(writeStream);
            
            video.on('end', () => {
                resolve({ filename, title });
            });
            
            video.on('error', (error) => {
                console.log(`خطأ في تحميل ${mediaType}:`, error.message);
                resolve({ filename: null, title: null });
            });
            
            writeStream.on('error', (error) => {
                console.log(`خطأ في كتابة الملف:`, error.message);
                resolve({ filename: null, title: null });
            });
            
        } catch (error) {
            console.log(`خطأ في التحميل: ${error.message}`);
            resolve({ filename: null, title: null });
        }
    });
}

// القائمة الرئيسية
function sendMainMenu(chatId) {
    const markup = Markup.inlineKeyboard([
        [
            Markup.button.callback('📧 انشاء ايميل', 'temp_email'),
            Markup.button.callback('📩 تحميل فيديوهات', 'video_download')
        ],
        [
            Markup.button.callback('🔗 اختصار الروابط', 'shorten_url'),
            Markup.button.callback('📰 اخبار اليوم', 'daily_news')
        ]
    ]);
    
    const text = `🎉 *مرحبا بك في البوت المتعدد* 🎉

🌟 *الخدمات المتاحة:*
• 📧 إنشاء إيميل مؤقت
• 📩 تحميل فيديوهات من اليوتيوب
• 🔗 اختصار الروابط
• 📰 أخبار اليوم

اختر الخدمة التي تريدها من الأزرار أدناه:`;
    
    bot.telegram.sendMessage(chatId, text, {
        parse_mode: 'Markdown',
        reply_markup: markup.reply_markup
    });
}

// أمر البدء
bot.start((ctx) => {
    sendMainMenu(ctx.chat.id);
});

// معالجة زر الإيميل
bot.action('temp_email', async (ctx) => {
    const markup = Markup.inlineKeyboard([
        [
            Markup.button.callback('📧 إنشاء بريد جديد', 'create_email'),
            Markup.button.callback('📬 تفقد الرسائل', 'check_email')
        ],
        [
            Markup.button.callback('📧 عرض البريد الحالي', 'show_current_email'),
            Markup.button.callback('🗑 حذف البريد', 'delete_email')
        ]
    ]);
    
    await ctx.reply('📭 *اختر أحد الخيارات للبريد المؤقت:*', {
        parse_mode: 'Markdown',
        reply_markup: markup.reply_markup
    });
});

// إنشاء إيميل جديد
bot.action('create_email', async (ctx) => {
    const userId = ctx.from.id;
    const result = await generateRandomEmail();
    
    if (!result) {
        await ctx.answerCbQuery('❌ فشل في إنشاء البريد. حاول مرة أخرى.');
        return;
    }

    userEmails.set(userId, result);
    userLastMsgIds.set(userId, []);
    
    // بدء مراقبة الإيميل في الخلفية
    watchEmail(userId).catch(error => {
        console.log('خطأ في مراقبة الإيميل:', error);
    });

    await ctx.reply(`✅ *تم إنشاء بريد مؤقت*\n\n📩 \`${result.email}\`\n\n📨 سيتم إعلامك فور وصول أي رسالة تلقائيًا.\nيمكنك استخدام هذا البريد للتسجيل في المواقع.`, {
        parse_mode: "Markdown"
    });
});

// عرض الإيميل الحالي
bot.action('show_current_email', async (ctx) => {
    const userId = ctx.from.id;
    if (!userEmails.has(userId)) {
        await ctx.answerCbQuery('❌ ليس لديك بريد مؤقت. أنشئ واحداً أولاً.');
        return;
    }

    const { email } = userEmails.get(userId);
    await ctx.reply(`📧 *بريدك المؤقت الحالي:*\n\n\`${email}\``, {
        parse_mode: "Markdown"
    });
});

// فحص الرسائل
bot.action('check_email', async (ctx) => {
    const userId = ctx.from.id;
    if (!userEmails.has(userId)) {
        await ctx.answerCbQuery('❌ ليس لديك بريد مؤقت. أنشئ واحداً أولاً.');
        return;
    }

    const { token } = userEmails.get(userId);
    
    try {
        const response = await axios.get("https://api.mail.tm/messages", {
            headers: { Authorization: `Bearer ${token}` },
            timeout: 10000
        });
        
        if (response.status !== 200 || !response.data["hydra:member"] || response.data["hydra:member"].length === 0) {
            await ctx.reply('📭 لا توجد رسائل جديدة حالياً.');
            return;
        }

        const messages = response.data["hydra:member"].slice(0, 5);
        let messagesText = "📬 *الرسائل الواردة:*\n\n";
        
        for (const msg of messages) {
            const detailResponse = await axios.get(`https://api.mail.tm/messages/${msg.id}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            
            const detail = detailResponse.data;
            const sender = detail.from?.address || "مجهول";
            const subject = detail.subject || "بدون عنوان";
            let body = detail.text || detail.html || "لا يوجد محتوى";
            
            if (body.length > 200) {
                body = body.substring(0, 200) + '...';
            }
            
            messagesText += `👤 *من:* ${sender}\n`;
            messagesText += `📝 *عنوان:* ${subject}\n`;
            messagesText += `📩 *محتوى:* ${body}\n`;
            messagesText += "━━━━━━━━━━━━━━━━\n";
        }

        await ctx.reply(messagesText, { parse_mode: "Markdown" });
        
    } catch (error) {
        await ctx.answerCbQuery('❌ حدث خطأ أثناء جلب الرسائل.');
    }
});

// حذف الإيميل
bot.action('delete_email', async (ctx) => {
    const userId = ctx.from.id;
    if (userEmails.has(userId)) {
        userEmails.delete(userId);
        userLastMsgIds.delete(userId);
        await ctx.reply('🗑 *تم حذف بريدك المؤقت بنجاح.*', {
            parse_mode: "Markdown"
        });
    } else {
        await ctx.answerCbQuery('❌ لا يوجد بريد مؤقت لحذفه.');
    }
});

// معالجة تحميل الفيديوهات
bot.action('video_download', async (ctx) => {
    await ctx.reply('🎬 *أرسل رابط الفيديو الذي تريد تحميله:*\n\nيدعم اليوتيوب فقط حالياً...', {
        parse_mode: 'Markdown'
    });
    
    ctx.session = { waitingForVideoUrl: true };
});

// معالجة رسائل المستخدم للفيديو
bot.on('text', async (ctx) => {
    if (ctx.session && ctx.session.waitingForVideoUrl) {
        const url = ctx.message.text.trim();
        const chatId = ctx.chat.id;
        
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            await ctx.reply('❌ الرابط غير صالح. يرجى إرسال رابط صحيح.');
            delete ctx.session.waitingForVideoUrl;
            return;
        }
        
        if (!ytdl.validateURL(url)) {
            await ctx.reply('❌ رابط اليوتيوب غير صالح. يرجى إرسال رابط يوتيوب صحيح.');
            delete ctx.session.waitingForVideoUrl;
            return;
        }
        
        const waitMsg = await ctx.reply('⏳ جاري تحميل الفيديو بأعلى جودة...');
        
        try {
            const { filename: videoFilename, title: videoTitle } = await downloadMedia(url, 'video');
            
            if (videoFilename && await fs.pathExists(videoFilename)) {
                try {
                    await ctx.deleteMessage(waitMsg.message_id);
                    
                    const caption = videoTitle ? `🎥 ${videoTitle}` : "✅ تم تحميل الفيديو بنجاح!";
                    const finalCaption = caption.length > 200 ? caption.substring(0, 197) + "..." : caption;
                    
                    await ctx.replyWithVideo(
                        { source: videoFilename },
                        { 
                            caption: finalCaption, 
                            parse_mode: 'Markdown',
                            supports_streaming: true
                        }
                    );
                    
                    // تنظيف الملف المؤقت
                    await fs.remove(videoFilename).catch(() => {});
                    
                } catch (error) {
                    await ctx.deleteMessage(waitMsg.message_id);
                    await ctx.reply(`⚠️ فشل في إرسال الفيديو. الخطأ: ${error.message}`);
                }
            } else {
                await ctx.editMessageText('❌ فشل في تحميل الفيديو. تأكد من صحة الرابط.', {
                    chat_id: chatId,
                    message_id: waitMsg.message_id
                });
            }
            
        } catch (error) {
            await ctx.editMessageText(`❌ حدث خطأ: ${error.message}`, {
                chat_id: chatId,
                message_id: waitMsg.message_id
            });
        }
        
        delete ctx.session.waitingForVideoUrl;
    } else if (ctx.session && ctx.session.waitingForUrl) {
        // معالجة اختصار الروابط
        const url = ctx.message.text.trim();
        const chatId = ctx.chat.id;
        
        if (!url.startsWith('http://') && !url.startsWith('https://')) {
            await ctx.reply('❌ الرابط غير صالح. يرجى إرسال رابط صحيح يبدأ بـ http:// أو https://');
            delete ctx.session.waitingForUrl;
            return;
        }
        
        const waitMsg = await ctx.reply('⏳ جاري اختصار الرابط...');
        
        try {
            const shortUrl = await shortenLink(url);
            
            let response;
            if (shortUrl) {
                response = `🔗 *الرابط المختصر:*\n\n${shortUrl}`;
            } else {
                response = '❌ فشل في اختصار الرابط. يرجى المحاولة لاحقاً أو التأكد من صحة الرابط.';
            }
            
            await ctx.deleteMessage(waitMsg.message_id);
            await ctx.reply(response, { parse_mode: 'Markdown' });
            
        } catch (error) {
            await ctx.deleteMessage(waitMsg.message_id);
            await ctx.reply('❌ حدث خطأ أثناء اختصار الرابط.');
        }
        
        delete ctx.session.waitingForUrl;
    }
});

// معالجة اختصار الروابط
bot.action('shorten_url', async (ctx) => {
    await ctx.reply('🔗 *أرسل الرابط الذي تريد اختصاره:*', {
        parse_mode: 'Markdown'
    });
    
    ctx.session = { waitingForUrl: true };
});

// معالجة أخبار اليوم
bot.action('daily_news', async (ctx) => {
    const userId = ctx.from.id;
    const chatId = ctx.chat.id;
    
    if (!checkNewsAttempts(userId)) {
        const today = new Date().toISOString().split('T')[0];
        const nextDay = new Date(Date.now() + 86400000).toISOString().split('T')[0];
        
        await ctx.answerCbQuery(
            `❌ لقد استخدمت جميع محاولاتك اليومية (${today})\n🔁 المحاولات تتجدد يوم ${nextDay}`,
            { show_alert: true }
        );
        return;
    }
    
    const attemptsLeft = newsAttempts.get(userId).count;
    
    const waitMsg = await ctx.reply('⏳ جاري جرب أحدث الأخبار العربية...');
    
    try {
        const newsData = await fetchNews();
        
        if (!newsData || !newsData.results || newsData.results.length === 0) {
            await ctx.editMessageText(
                '⚠️ عذراً، لم أتمكن من جلب الأخبار الآن. يرجى المحاولة لاحقاً.',
                { chat_id: chatId, message_id: waitMsg.message_id }
            );
            return;
        }
        
        const articles = newsData.results.slice(0, 5);
        await ctx.deleteMessage(waitMsg.message_id);
        
        for (const article of articles) {
            const title = article.title || 'بدون عنوان';
            const description = article.description || 'بدون وصف';
            const content = (article.content || '').substring(0, 300);
            const link = article.link || '#';
            
            let messageText = `📰 *${title}*\n\n`;
            if (description && description !== 'بدون وصف') {
                messageText += `${description}\n\n`;
            }
            if (content) {
                messageText += `${content}...\n\n`;
            }
            messageText += `[📖 اقرأ المزيد](${link})`;
            
            try {
                await ctx.reply(messageText, {
                    parse_mode: 'Markdown',
                    disable_web_page_preview: false
                });
            } catch (error) {
                console.log(`خطأ في إرسال الخبر: ${error.message}`);
            }
        }
        
        await ctx.reply(`📊 المحاولات المتبقية اليوم: ${attemptsLeft}/3`, {
            parse_mode: 'Markdown'
        });
        
    } catch (error) {
        await ctx.editMessageText(
            '⚠️ عذراً، حدث خطأ أثناء جلب الأخبار.',
            { chat_id: chatId, message_id: waitMsg.message_id }
        );
    }
    
    await ctx.answerCbQuery();
});

// معالجة الرسائل غير المعروفة
bot.on('message', (ctx) => {
    const messageText = ctx.message.text;
    
    if (messageText.startsWith('/')) {
        ctx.reply('❌ الأمر غير معروف. استخدم /start للبدء');
    } else if (!ctx.session) {
        ctx.reply('❌ لم أفهم طلبك. استخدم /start لرؤية القائمة الرئيسية.');
    }
});

// تهيئة الجلسة
bot.use((ctx, next) => {
    if (!ctx.session) {
        ctx.session = {};
    }
    return next();
});

// تشغيل البوت
bot.launch().then(() => {
    console.log('🤖 البوت يعمل الآن...');
}).catch(error => {
    console.log('❌ خطأ في تشغيل البوت:', error);
});

// معالجة الإيقاف الأنظف
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));