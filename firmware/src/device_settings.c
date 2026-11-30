/* SPDX-License-Identifier: GPL-3.0-only */
/* Main-loop settings transaction. Needs the settings pack/store hooks,
 * flash_ok, boot_safe, patches_up and ui_dirty. */
/* DEVICE_SETTINGS: empty reads; 17 bytes set name[16] and return percent; the one byte 1 reads with the settings that
 * came later (D-1460). Reply status, name[16], percent, physical serial[16]; to the one-byte read also VEL TO LEVEL in %
 * (cfg.vel_level, 0 off). A firmware before it answers that read status 1 with the 34 bytes, so the editor knows it
 * cannot report them. Save before replying. */
static __attribute__((noinline)) int m1_device_settings(const uint8_t *p, uint32_t n, uint8_t *out)   /* (not inlined: #1452) */
{
    uint8_t status=0, more=n==1 && p[0]==1;
    if (n && !more) {
        if (n!=17 || p[16]>100 || !di_valid_name(p)) status=1;
        else if (!flash_ok || boot_safe || !patches_up) status=6;
        else {
            char old[17]; uint8_t level=di_level, set[SET_LEN];
            for (uint32_t i=0;i<17;i++) old[i]=di_name[i];
            for (uint32_t i=0;i<16;i++) di_name[i]=(char)p[i];
            di_name[16]=0; di_level=p[16]; settings_pack(set);
            if (store_write(SL_SETTINGS,0,set,SET_LEN)) {
                for (uint32_t i=0;i<17;i++) di_name[i]=old[i];
                di_level=level; status=6;
            }
            ui_dirty=1;
        }
    }
    out[0]=status;
    for (uint32_t i=0;i<16;i++) { out[1+i]=(uint8_t)di_name[i]; out[18+i]=di_serial[i]; }
    out[17]=di_level;
    if (!more) return 34;
    out[34]=cfg.vel_level;
    return 35;
}
