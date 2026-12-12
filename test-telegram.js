import 'dotenv/config';

const token = process.env.TELEGRAM_BOT_TOKEN;
const chatId = process.env.TELEGRAM_CHAT_ID;

async function test() {
  if (!token || !chatId) {
    console.error('❌ Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID in .env');
    process.exit(1);
  }

  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const payload = {
    chat_id: chatId,
    text: "🎉 *SUCCESS!* \n\nYour BookMyShow Ticket Tracker Telegram integration is working perfectly. You are ready for Bot-Hosting.net deployment.",
    parse_mode: "Markdown"
  };

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    
    const data = await response.json();
    if (data.ok) {
      console.log('✅ Telegram message sent successfully! Check your phone.');
    } else {
      console.error('❌ Telegram API Error:', data);
    }
  } catch (err) {
    console.error('❌ Network Error:', err.message);
  }
}

test();