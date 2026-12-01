/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#define FELUCCA_DEVICE_IDENTITY 1
#define M1_NAME 20u
#define M1_SLOTS 64u
static uint32_t bank_slots = M1_SLOTS;  /* (proto.c's) */
static uint8_t m1_up[3840];             /* (proto.c's: the store's scan keeps half its table there) */
#define M1_PATCH_MAX 3840u
#define ENG_POOL
#include "../src/device_identity.h"
static uint8_t flash[0x100000], saved[0x100000];
static int cut=-1;
static int st_read(uint32_t a, void *p, uint32_t n) { assert(a+n<=sizeof flash); memcpy(p,flash+a,n); return 0; }
static int st_erase(uint32_t a) { if(cut==0) return -1; if(cut>0) cut--; memset(flash+a,255,4096); return 0; }
static int st_prog(uint32_t a, const uint8_t *p, uint32_t n) {
    for(uint32_t i=0;i<n;i++) { if(cut==0) return -1; if(cut>0) cut--; flash[a+i]&=p[i]; } return 0;
}
static uint16_t m1_crc16(const uint8_t *p,uint32_t n) {
    uint16_t crc=0xffff; for(uint32_t i=0;i<n;i++) { crc^=(uint16_t)p[i]<<8; for(unsigned k=0;k<8;k++) crc=(uint16_t)((crc<<1)^((crc&0x8000)?0x1021:0)); } return crc;
}
static void fm1_wdt_feed(void) {}
#include "../src/slotstore.c"
#include "../src/patstore.c"
#define SET_LEN 16u
static uint8_t flash_ok=1, boot_safe, patches_up=1, ui_dirty;
static void settings_pack(uint8_t *p) { memset(p,0,16); p[0]=1; }
static int store_write(uint32_t id,const char *name,const uint8_t *p,uint32_t n) { return sl_write(id,name,p,n); }
/* the master EQ's settings as main.c's settings extension packs them (master_eq.h meq_pack, meq_unpack, meq_defaults) */
#define MEQ_BYTES 4u
static uint8_t meq[4] = {0, 0, 0, 20};
static void meq_pack(uint8_t *d) { memcpy(d, meq, 4); }
static void meq_unpack(const uint8_t *d) { memcpy(meq, d, 4); }
static void meq_defaults(void) { static const uint8_t flat[4] = {0, 0, 0, 20}; memcpy(meq, flat, 4); }
#include "../src/pad_map.h"
static struct { uint8_t clock_delay, mpe, vel_level, quantize; } cfg;   /* (ui.c's: CLOCK IN DELAY, #870; MPE, #1404; VEL TO LEVEL, D-1460; QUANTIZE, D-843) */
enum { MPE_OFF, MPE_AUTO, MPE_ON };                           /* (ui.c's) */
#define CIN_DELAY_MAX 200u
#define VEL_LEVEL_STEP 5u
#include "../src/settings_ext.h"
/* #1107: the settings extension lives beside the settings record, written with it; older firmware sees only the record */
static void settings_ext_test(void)
{
    static const uint8_t mine[4] = {0xFA, 2, 4, 26}, theirs[4] = {6, 0, 0xF0, 3}, flat[4] = {0, 0, 0, 20};
    uint8_t payload[16] = {1, 2, 3}, ext[SET_EXT_LEN], read[16];
    uint32_t n;
    sl_hdr_t h;
    memset(flash, 255, sizeof flash); cut = -1; sl_scan();
    assert(sl_write(SL_SETTINGS, 0, payload, 16) == 0);       /* an older firmware's record: no extension, the EQ flat */
    memcpy(meq, mine, 4); settings_ext_load(); assert(!memcmp(meq, flat, 4) && cfg.mpe == MPE_AUTO);   /* (#1404: MPE at AUTO) */
    memcpy(meq, mine, 4); settings_ext_pack(ext);
    assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, ext, SET_EXT_LEN) == 0);
    meq_defaults(); sl_scan(); settings_ext_load();
    assert(!memcmp(meq, mine, 4));                              /* kept across a power cycle (a new scan) */
    pad_set(0, 36); pad_set(23, 51); pad_on = 0; settings_ext_pack(ext);   /* #1067: the pad map, after the EQ */
    assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, ext, SET_EXT_LEN) == 0);
    pad_defaults(); sl_scan(); settings_ext_load();
    assert(pad_note[0] == 36 && pad_note[23] == 51 && pad_count() == 2 && !pad_on && !memcmp(meq, mine, 4));
    cfg.clock_delay = 70; cfg.mpe = MPE_OFF; settings_ext_pack(ext);   /* #870: CLOCK IN DELAY, after the pad map */
    assert(ext[1] == MEQ_BYTES + PAD_BYTES + 4u && ext[2 + MEQ_BYTES + PAD_BYTES] == 70 && ext[3 + MEQ_BYTES + PAD_BYTES] == 0);
    assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, ext, SET_EXT_LEN) == 0);
    cfg.clock_delay = 0; pad_defaults(); sl_scan(); settings_ext_load();
    assert(cfg.clock_delay == 70 && pad_note[23] == 51 && pad_count() == 2 && !memcmp(meq, mine, 4) && !cfg.mpe);
    cfg.mpe = MPE_ON; settings_ext_pack(ext);                   /* #1404: MPE, after CLOCK IN DELAY: 0 OFF, 1 ON, 2 AUTO */
    assert(ext[3 + MEQ_BYTES + PAD_BYTES] == 1);
    assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, ext, SET_EXT_LEN) == 0);
    cfg.mpe = MPE_OFF; sl_scan(); settings_ext_load();
    assert(cfg.mpe == MPE_ON && cfg.clock_delay == 70);
    cfg.mpe = MPE_AUTO; settings_ext_pack(ext);
    assert(ext[3 + MEQ_BYTES + PAD_BYTES] == 2);
    assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, ext, SET_EXT_LEN) == 0);
    cfg.mpe = MPE_OFF; sl_scan(); settings_ext_load();
    assert(cfg.mpe == MPE_AUTO && cfg.clock_delay == 70);
    {   /* an extension from before MPE (CLOCK IN DELAY's, 30 bytes): MPE at AUTO */
        uint8_t old[SET_EXT_LEN];
        uint32_t crc;
        settings_ext_pack(old);
        old[1] = MEQ_BYTES + PAD_BYTES + 1u;
        crc = m1_crc16(old, 2u + old[1]);
        old[2u + old[1]] = (uint8_t)crc;
        old[3u + old[1]] = (uint8_t)(crc >> 8);
        assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, old, SET_EXT_LEN - 1u) == 0);
        sl_scan(); settings_ext_load();
        assert(cfg.mpe == MPE_AUTO && cfg.clock_delay == 70 && pad_note[23] == 51);
    }
    {   /* what the firmware before it (the pad map's) reads of this extension: the CRC over the length byte's bytes holds,
         * and the EQ and the pad map sit where they did */
        uint32_t m = 2u + ext[1];
        assert(m1_crc16(ext, m) == (uint32_t)(ext[m] | ext[m + 1u] << 8) && ext[2 + MEQ_BYTES] == pad_on);
    }
    {   /* an extension from before CLOCK IN DELAY (the pad map's, 29 bytes): its EQ and pad map, the delay at 0 ms; a value
         * past 200 reads as 200 */
        uint8_t old[SET_EXT_LEN];
        uint32_t crc;
        settings_ext_pack(old);
        old[1] = MEQ_BYTES + PAD_BYTES;
        crc = m1_crc16(old, 2u + old[1]);
        old[2u + old[1]] = (uint8_t)crc;
        old[3u + old[1]] = (uint8_t)(crc >> 8);
        assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, old, SET_EXT_LEN - 2u) == 0);
        sl_scan(); settings_ext_load();
        assert(cfg.clock_delay == 0 && !cfg.vel_level && pad_note[23] == 51 && !memcmp(meq, mine, 4));
        cfg.clock_delay = 250; settings_ext_pack(old);
        assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, old, SET_EXT_LEN) == 0);
        sl_scan(); settings_ext_load();
        assert(cfg.clock_delay == CIN_DELAY_MAX);
    }
    {   /* D-1460: VEL TO LEVEL, after MPE: kept across a power cycle; an extension from before it (MPE's, 31 bytes) keeps
         * the delay and MPE and reads off; past 100 reads off, between the steps the step below */
        uint8_t old[SET_EXT_LEN];
        uint32_t crc;
        cfg.clock_delay = 70; cfg.mpe = MPE_ON; cfg.vel_level = 35; settings_ext_pack(old);
        assert(old[3 + MEQ_BYTES + PAD_BYTES] == 1 && old[4 + MEQ_BYTES + PAD_BYTES] == 35);
        assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, old, SET_EXT_LEN) == 0);
        cfg.vel_level = 0; cfg.mpe = MPE_OFF; cfg.clock_delay = 0; sl_scan(); settings_ext_load();
        assert(cfg.vel_level == 35 && cfg.mpe == MPE_ON && cfg.clock_delay == 70 && pad_note[23] == 51);
        old[1] = MEQ_BYTES + PAD_BYTES + 2u;
        crc = m1_crc16(old, 2u + old[1]);
        old[2u + old[1]] = (uint8_t)crc;
        old[3u + old[1]] = (uint8_t)(crc >> 8);
        assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, old, SET_EXT_LEN - 1u) == 0);
        sl_scan(); settings_ext_load();
        assert(!cfg.vel_level && cfg.mpe == MPE_ON && cfg.clock_delay == 70);
        cfg.mpe = MPE_OFF;
        cfg.vel_level = 101; settings_ext_pack(old);
        assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, old, SET_EXT_LEN) == 0);
        sl_scan(); settings_ext_load();
        assert(!cfg.vel_level);
        cfg.vel_level = 37; settings_ext_pack(old);
        assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, old, SET_EXT_LEN) == 0);
        sl_scan(); settings_ext_load();
        assert(cfg.vel_level == 35);
        cfg.vel_level = 0;
    }
    {   /* D-843: QUANTIZE, after VEL TO LEVEL: kept across a power cycle; an extension from before it (VEL TO LEVEL's, 32
         * bytes) keeps VEL TO LEVEL and reads 100 %; past OFF reads 100 % */
        uint8_t old[SET_EXT_LEN];
        uint32_t crc;
        cfg.vel_level = 35; cfg.quantize = 2; settings_ext_pack(old);
        assert(old[5 + MEQ_BYTES + PAD_BYTES] == 2);
        assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, old, SET_EXT_LEN) == 0);
        cfg.vel_level = 0; cfg.quantize = 0; sl_scan(); settings_ext_load();
        assert(cfg.quantize == 2 && cfg.vel_level == 35);
        old[1] = MEQ_BYTES + PAD_BYTES + 3u;
        crc = m1_crc16(old, 2u + old[1]);
        old[2u + old[1]] = (uint8_t)crc;
        old[3u + old[1]] = (uint8_t)(crc >> 8);
        assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, old, SET_EXT_LEN - 1u) == 0);
        sl_scan(); settings_ext_load();
        assert(!cfg.quantize && cfg.vel_level == 35);
        cfg.quantize = 3; settings_ext_pack(old);
        assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, old, SET_EXT_LEN) == 0);
        sl_scan(); settings_ext_load();
        assert(!cfg.quantize);
        cfg.vel_level = 0;
    }
    {                                                           /* an extension from before the pad map (4 bytes): its EQ, the map empty */
        uint8_t old[8] = {SET_EXT_VERSION, MEQ_BYTES};
        uint32_t crc;
        memcpy(old + 2, mine, 4);
        crc = m1_crc16(old, 6);
        old[6] = (uint8_t)crc;
        old[7] = (uint8_t)(crc >> 8);
        assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, old, 8) == 0);
        meq_defaults(); sl_scan(); settings_ext_load();
        assert(!memcmp(meq, mine, 4) && !pad_count() && pad_on && !cfg.clock_delay && !cfg.vel_level);
    }
    assert(!sl_head(SL_SETTINGS, &h, 1) && h.len == 16);        /* what an older firmware reads: the 16 bytes, their CRC */
    assert(!sl_read(SL_SETTINGS, read, &n, 0) && n == 16 && !memcmp(read, payload, 16));
    flash[sl_sector_addr(sl_sec[SL_SETTINGS]) + SL_PAYLOAD + SL_EXT_AT + 3] ^= 1;   /* a damaged extension: flat */
    settings_ext_load(); assert(!memcmp(meq, flat, 4));
    memcpy(meq, mine, 4); settings_ext_pack(ext);
    assert(sl_write_ext(SL_SETTINGS, 0, payload, 16, ext, SET_EXT_LEN) == 0);
    memcpy(saved, flash, sizeof flash);
    for (int stop = 0; stop <= 80; stop++) {                    /* a cut at any byte: the old EQ or the new one, never a mix */
        memcpy(flash, saved, sizeof flash); cut = -1; sl_scan();
        memcpy(meq, theirs, 4); settings_ext_pack(ext); cut = stop;
        (void)sl_write_ext(SL_SETTINGS, 0, payload, 16, ext, SET_EXT_LEN);
        cut = -1; sl_scan(); settings_ext_load();
        assert(!memcmp(meq, mine, 4) || !memcmp(meq, theirs, 4));
    }
    memcpy(flash, saved, sizeof flash); sl_scan();
    assert(sl_write(SL_SETTINGS, 0, payload, 16) == 0);       /* an older firmware writes the settings again: the EQ flat */
    sl_scan(); memcpy(meq, mine, 4); settings_ext_load(); assert(!memcmp(meq, flat, 4));
    assert(sl_write_ext(SL_SETTINGS, 0, payload, SL_EXT_AT + 1u, ext, SET_EXT_LEN) == -1);   /* (a record over the extension) */
    puts("Settings extension: kept beside the record, older records and damage read flat, atomic with the record");
}
#include "../src/device_settings.c"
int main(void) {
    uint8_t p[20]={0}, payload[16]={1,2,3}, read[16]; uint32_t n;
    memset(flash,255,sizeof flash); sl_scan();
    assert(!di_unpack(p)); /* legacy header has no extension */
    strcpy(di_name,"STAGE"); di_level=73; di_pack(p);
    for(unsigned i=0;i<20;i++) { uint8_t old=p[i]; p[i]^=1; assert(!di_unpack(p)); p[i]=old; }
    assert(di_unpack(p));
    assert(sl_write(SL_SETTINGS,0,payload,16)==0);
    sl_hdr_t h; assert(!sl_head(SL_SETTINGS,&h,1)); assert(h.len==16);
    memset(di_name,0,sizeof di_name); assert(di_unpack((uint8_t*)h.name)); assert(!strcmp(di_name,"STAGE") && di_level==73);
    assert(!sl_read(SL_SETTINGS,read,&n,0) && n==16 && !memcmp(read,payload,16));
    memcpy(saved,flash,sizeof flash);
    /* Every possible interrupted byte of the settings transaction leaves
     * either the old settings/name or the complete new settings/name. */
    for(int stop=0;stop<=66;stop++) {
        memcpy(flash,saved,sizeof flash); cut=-1; sl_scan();
        strcpy(di_name,"DESK"); di_level=0; cut=stop;
        (void)sl_write(SL_SETTINGS,0,payload,16);
        cut=-1; sl_scan(); assert(!sl_head(SL_SETTINGS,&h,1)); assert(di_unpack((uint8_t*)h.name));
        assert((!strcmp(di_name,"STAGE") && di_level==73) || (!strcmp(di_name,"DESK") && di_level==0));
    }
    for(unsigned i=0;i<16;i++) di_serial[i]=(uint8_t)(i+1);
    sl_clear_all(); /* physical serial is outside the erased settings */
    for(unsigned i=0;i<16;i++) assert(di_serial[i]==i+1);
    memcpy(flash,saved,sizeof flash); sl_scan();
    uint8_t request[17]={ 'R','I','G' }, reply[35]; request[16]=40;
    memcpy(saved,flash,sizeof flash); boot_safe=1;
    assert(m1_device_settings(request,17,reply)==34 && reply[0]==6);
    assert(!memcmp(flash,saved,sizeof flash)); /* safe mode must never touch an unscanned bank */
    boot_safe=0; patches_up=0;
    assert(m1_device_settings(request,17,reply)==34 && reply[0]==6 && !memcmp(flash,saved,sizeof flash));
    patches_up=1; cut=0;
    char before[17]; memcpy(before,di_name,17); uint8_t old_level=di_level;
    assert(m1_device_settings(request,17,reply)==34 && reply[0]==6 && !memcmp(di_name,before,17) && di_level==old_level);
    cut=-1;
    assert(m1_device_settings(request,17,reply)==34 && reply[0]==0 && !strcmp(di_name,"RIG") && di_level==40);
    assert(!sl_head(SL_SETTINGS,&h,1) && di_unpack((uint8_t*)h.name) && !strcmp(di_name,"RIG"));
    {   /* D-1460: the one-byte read (1) adds VEL TO LEVEL after the 34 bytes and writes nothing; any other one byte is refused */
        uint8_t more=1, other=2;
        memcpy(saved,flash,sizeof flash); cfg.vel_level=35; reply[34]=0xEE;
        assert(m1_device_settings(&more,1,reply)==35 && reply[0]==0 && !strcmp((char *)reply+1,"RIG") && reply[17]==40 && reply[34]==35);
        assert(reply[18]==1 && reply[33]==16 && !memcmp(flash,saved,sizeof flash));
        cfg.vel_level=0;
        assert(m1_device_settings(&more,1,reply)==35 && reply[34]==0);
        reply[34]=0xEE;
        assert(m1_device_settings(&other,1,reply)==34 && reply[0]==1 && reply[34]==0xEE && !memcmp(flash,saved,sizeof flash));
        assert(m1_device_settings(request,0,reply)==34 && reply[0]==0 && reply[17]==40);
    }
    puts("Device identity: legacy payload, CRC, atomic header persistence and reset passed");
    settings_ext_test();
}
