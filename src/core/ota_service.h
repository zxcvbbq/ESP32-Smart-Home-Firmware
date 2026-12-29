#ifndef OTA_SERVICE_H
#define OTA_SERVICE_H

void ota_begin(const char *hostname, const char *password);

void ota_loop(bool wifiConnected);

#endif // OTA_SERVICE_H
