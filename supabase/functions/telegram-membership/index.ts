import {handleCatalogue} from "./cinex-catalogue.ts";
import { guarded, TelegramFailure, isOwner } from "./cinex-control.ts";
import { setupActuRelay,upgradeFilmButtons,handlePublish, publishTick, publishPreflight, Review as PublishReview } from "./cinex-publish.ts";
import { handleArchive, archiveContinuation, archivePreflight } from "./cinex-archive.ts";
import { serve } from "https://deno.land/std@0.170.0/http/server.ts";

const TELEGRAM_BOT_TOKEN =
  Deno.env.get("TELEGRAM_BOT_TOKEN") ||
  Deno.env.get("FOOTBALL_NEWS_BOT_TOKEN") ||
  "";

const LINK_PREFIX = "MX_ADHESION_";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function expectedWebhookSecret() {
  return "mx_" + (await sha256Hex(TELEGRAM_BOT_TOKEN)).slice(0, 48);
}

async function telegram(method: string, payload: Record<string, unknown>) {
  let multipart: FormData | undefined;
  if (method === "cinexReportDocument") {
    const uid=Number(payload.chat_id),csv=payload.csv;
    if(!Number.isSafeInteger(uid)||uid<=0||typeof csv!=="string"||csv.length>4096||!csv.startsWith("\uFEFFdebut_utc;fin_utc;")||!await isOwner(telegram,uid))throw new Error("Export privé refusé.");
    multipart=new FormData();multipart.append("chat_id",String(uid));multipart.append("document",new Blob([csv],{type:"text/csv;charset=utf-8"}),"cinex-rapport.csv");method="sendDocument";
  }
  const response = await fetch(
    `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: multipart ? undefined : { "Content-Type": "application/json" },
      body: multipart || JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    },
  );
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body?.ok !== true) {
    // Only an explicit Bot API rejection is definite. HTML, gateway errors or malformed JSON are uncertain.
    if (body?.ok === false && Number.isInteger(body.error_code) && body.error_code >= 400) {
      throw new TelegramFailure(method, body.error_code, Number(body?.parameters?.retry_after || 0));
    }
    throw new Error("Réponse Telegram non confirmée");
  }
  return body.result;
}

const mediaApi = guarded(telegram);

function displayName(request: any) {
  const user = request?.from || {};
  const full = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
  return full || user.username || "supporter";
}

function channelLabel(request: any) {
  const linkName = String(request?.invite_link?.name || "");
  const key = linkName.startsWith(LINK_PREFIX)
    ? linkName.slice(LINK_PREFIX.length)
    : "";
  const labels: Record<string, string> = {
    LIVE: "Pronos Live",
    COUPONS: "Coupons du jour",
    ACTU_FOOT: "Actu Foot",
  };
  return labels[key] || request?.chat?.title || "Mr XPRONOS";
}

serve(async (req) => {
  if (req.method !== "POST") {
    return json({ ok: true, service: "telegram-membership", cinex_archive: "main-bot-v1", cinex_publish: "lists-v1.1" });
  }
  const tick = await publishTick(req, mediaApi);
  if (tick) return tick;
  const continuation = await archiveContinuation(req, mediaApi);
  if (continuation) return continuation;

  if (!TELEGRAM_BOT_TOKEN) {
    console.error("TELEGRAM_BOT_TOKEN absent");
    return json({ ok: false, error: "Bot token absent" }, 500);
  }

  const expected = await expectedWebhookSecret();
  const received = req.headers.get("x-telegram-bot-api-secret-token") || "";
  if (received !== expected) {
    console.warn("Webhook secret invalide");
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  let update: any;
  try {
    update = await req.json();
  } catch {
    return json({ ok: false, error: "JSON invalide" }, 400);
  }

  if (update?.cinex_archive_preflight === true) {
    try { const report = await archivePreflight(telegram); const publication = await publishPreflight(telegram); return json({...report,...publication}, report.ok && publication.publish_ready ? 200 : 503); }
    catch { return json({ ok: false, error: 'archive_preflight_failed' }, 503); }
  }
  if (update?.cinex_actu_relay_setup_v1===true) {
    try { return json({ok:true,actu:await setupActuRelay(mediaApi)}); }
    catch { return json({ok:false,error:"actu_setup_failed"},503); }
  }
  if (["audit","apply"].includes(update?.cinex_film_cta_v3)) {
    try {
      const summary=Date.now()<Date.parse("2026-12-28T04:00:00Z")?await upgradeFilmButtons(mediaApi,update.cinex_film_cta_v3==="apply"):null;
      return json({ok:true,summary});
    }catch{return json({ok:false},503);}
  }
  // A cached keyboard from the previous release must never trigger a background delivery.
  if (String(update?.callback_query?.data||"").startsWith("cinex:film:")) {
    await telegram("answerCallbackQuery",{callback_query_id:update.callback_query.id,
      text:"Rouvre la fiche sur @mrxpronosfr et appuie sur le nouveau bouton de téléchargement.",show_alert:true})
      .catch(()=>console.warn("cine_old_button_expired"));
    return json({ok:true});
  }
  if (!update?.chat_join_request) {
    try {
      if (await handleCatalogue(update, telegram)) return json({ok:true,catalogue:true});
      try {
        if (await handlePublish(update, mediaApi)) return json({ ok: true, publish: true });
      } catch (error) {
        if (error instanceof PublishReview && (update.message || update.callback_query?.message)?.chat?.type === "private") {
          await telegram("sendMessage", {chat_id:(update.message || update.callback_query.message).chat.id,text:error.message});
          return json({ok:true,review:true});
        }
        throw error;
      }
      if (await handleArchive(update, mediaApi)) return json({ ok: true, archive: true });
    } catch (error) {
      console.error("CINEX_ARCHIVE_WEBHOOK", error instanceof Error ? error.name : "error");
      // A retry can safely re-read the persistent session. Telegram writes
      // are guarded by database receipts and are never blindly replayed.
      return json({ ok: false, error: "archive_webhook_failed" }, 503);
    }
  }
  const request = update?.chat_join_request;
  if (!request) {
    return json({ ok: true, ignored: "not_chat_join_request" });
  }

  const inviteName = String(request?.invite_link?.name || "");
  if (!inviteName.startsWith(LINK_PREFIX)) {
    console.log("JOIN_REQUEST_IGNORED", {
      chat_id: request?.chat?.id,
      invite_name: inviteName,
    });
    return json({ ok: true, ignored: "not_mrxpronos_membership_link" });
  }

  const chatId = request?.chat?.id;
  const userId = request?.from?.id;
  const userChatId = request?.user_chat_id;

  if (!chatId || !userId) {
    return json({ ok: false, error: "Join request incomplete" }, 400);
  }

  const label = channelLabel(request);
  const name = displayName(request)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const safeLabel = String(label)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

  // Telegram permet au bot d'écrire au user_chat_id pendant quelques minutes
  // tant que la demande n'a pas encore été traitée.
  if (userChatId) {
    try {
      await telegram("sendMessage", {
        chat_id: userChatId,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        text:
          "👑 <b>BIENVENUE CHEZ MR XPRONOS</b>\n\n" +
          `<i>Salut <b>${name}</b> 👋</i>\n\n` +
          `<blockquote>✅ Ta demande pour <b>${safeLabel}</b> a bien été reçue.</blockquote>\n\n` +
          "<b>Ton accès est en cours de validation.</b>\n\n" +
          "Une fois dans le canal :\n" +
          "• <b>active la cloche 🔔</b>\n" +
          "• consulte les dernières publications\n" +
          "• reste attentif aux nouvelles alertes\n\n" +
          "<blockquote>⚡ Le bon contenu, au bon moment.</blockquote>\n\n" +
          "<i>Merci de rejoindre la communauté Mr XPRONOS.</i>",
      });
    } catch (error) {
      // Une erreur de DM ne doit pas empêcher l'adhésion.
      console.warn("JOIN_WELCOME_DM_FAILED", String(error));
    }
  }

  try {
    await telegram("approveChatJoinRequest", {
      chat_id: chatId,
      user_id: userId,
    });
  } catch (error) {
    console.error("JOIN_APPROVAL_FAILED", String(error));
    return json({ ok: false, error: "approval_failed" }, 502);
  }

  console.log("JOIN_APPROVED", {
    chat_id: chatId,
    user_id: userId,
    channel: label,
    invite_name: inviteName,
  });

  return json({ ok: true, approved: true, channel: label });
});

