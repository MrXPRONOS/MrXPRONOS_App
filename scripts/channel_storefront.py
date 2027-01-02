"""Daily public storefront. Only the owner session may manage this channel."""
import asyncio
import os
import secrets
from pathlib import Path

HERE=Path(__file__).resolve().parent
HANDLES=('CanauxMrXpronos','MarcheCanauxTG','CanauxAVendreTG')
TITLE='Canaux Telegram à vendre | MR XPRONOS'

async def check(client,api):
    own=[]
    async for d in client.iter_dialogs():
        ch=d.entity
        if isinstance(ch,api.types.Channel) and ch.creator:
            own.append(ch)
    print('STOREFRONT_PREFLIGHT',sum(bool(ch.username) for ch in own),'OWNED_PUBLIC',flush=True)
    if any(ch.title==TITLE and ch.username and ch.username.lower() in [n.lower() for n in HANDLES] for ch in own):
        print('STOREFRONT_EXISTS')
        return
    await client(api.functions.channels.GetAdminedPublicChannelsRequest(check_limit=True))
    for name in HANDLES:
        try:
            available=await client(api.functions.channels.CheckUsernameRequest(
                channel=api.types.InputChannelEmpty(),username=name))
            print('STOREFRONT_USERNAME',name,'AVAILABLE' if available else 'UNAVAILABLE')
        except api.errors.FloodWaitError:raise
        except api.errors.RPCError as exc:
            print('STOREFRONT_CHECK',name,type(exc).__name__)
        await asyncio.sleep(1)

async def main():
    from telethon import errors
    from telethon.tl import types, functions
    from types import SimpleNamespace
    api=SimpleNamespace(types=types,functions=functions,errors=errors)
    from telegram_channel_monitor_v2 import DB,env,TelegramClient,StringSession
    mode=os.getenv('CATALOGUE_MODE') or 'sync'
    if os.getenv('GITHUB_EVENT_NAME')=='push':
        mode=(HERE.parent/'.github/telegram-triggers/channel-storefront.txt').read_text().strip().split()[0]
    db=DB()
    owner=secrets.token_hex(20)
    if db.rpc('telegram_monitor_acquire',p_owner=owner,p_minutes=25)!='ok':
        raise RuntimeError('SessionBusy')
    client=None
    failure=None
    cooldown=0
    try:
        client=TelegramClient(StringSession(env('TG_SESSION_STRING')),int(env('TG_API_ID')),env('TG_API_HASH'),
                              request_retries=0,connection_retries=2,flood_sleep_threshold=0,receive_updates=False)
        await client.connect()
        if not await client.is_user_authorized():raise RuntimeError('Unauthorized')
        await check(client,api)
    except api.errors.FloodWaitError as exc:
        cooldown=min(604800,2*(max(60,exc.seconds or 60)+120))
        failure='FloodWaitError'
        raise
    except Exception as exc:
        failure=type(exc).__name__
        raise
    finally:
        try:
            if client:await client.disconnect()
        finally:
            db.rpc('telegram_monitor_release',p_owner=owner,p_cooldown_seconds=cooldown,p_error=failure)

if __name__=='__main__':
    try:asyncio.run(main())
    except Exception as exc:
        print('STOREFRONT_FAILED',type(exc).__name__)
        raise SystemExit(1) from None
