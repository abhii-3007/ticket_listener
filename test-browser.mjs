
import { chromium } from "playwright";
import { writeFile } from "node:fs/promises";

const url =
  "https://in.bookmyshow.com/cinemas/bengaluru/amb-cinemas-kapali-bengaluru/buytickets/ACKB/20261221";

const browser = await chromium.launch({
  headless: true
});

try {
  const page = await browser.newPage();

  console.log("Opening BookMyShow...");

  const response = await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: 60000
  });

  const status = response?.status();

  console.log("HTTP Status:", status);
  console.log("Page Title:", await page.title());
  console.log("Final URL:", page.url());

  if (status === 403 || status === 429) {
    console.log("Access restricted. Stopping.");
  } else {
    const text = await page.locator("body").innerText();

    console.log("\nPage content:\n");
    console.log(text.slice(0, 5000));

    await page.screenshot({
      path: "bms-test.png",
      fullPage: true
    });

    await writeFile("bms-test.html", await page.content());

    console.log("\nMovie found:",
      /avengers.*doomsday/i.test(text));

    console.log("Dolby Cinema found:",
      /dolby cinema/i.test(text));

    console.log("English found:",
      /english/i.test(text));
  }
} catch (error) {
  console.error("Error:", error.message);
} finally {
  await browser.close();
}
