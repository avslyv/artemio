/*
 * Без аргументов ищет artemio (artemio.exe в Windows).
 * С аргументом ищет по пути к исполняемому файлу.
 * Выводит по одному PID на строку. Коды выхода: 0 — найдено,
 * 1 — совпадений нет, 2 — ошибка аргументов или перечисления.
 *
 * Сборка из корня проекта после создания каталога .build
 * MSVC:        cl /nologo /utf-8 /W4 /O2 /Fo.build\find_artemio.obj /Fe.build\find_artemio.exe scripts\find_artemio.c
 * MinGW:       gcc -municode -std=c99 -O2 -Wall -o .build/find_artemio.exe scripts/find_artemio.c
 * Linux/macOS: cc -std=c99 -O2 -Wall -o .build/find_artemio scripts/find_artemio.c
 */

#ifdef __linux__
#define _XOPEN_SOURCE 700
#endif

#include <stdio.h>
#include <stdlib.h>

#ifdef _WIN32

#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0600
#endif
#include <windows.h>
#include <tlhelp32.h>
#include <wchar.h>

static int image_path_matches(DWORD pid, const wchar_t *target)
{
    /* Для чтения пути достаточно ограниченного доступа на запрос. */
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (process == NULL)
        return 0;

    wchar_t image[32768];
    DWORD length = (DWORD)(sizeof(image) / sizeof(image[0]));
    BOOL read_path = QueryFullProcessImageNameW(process, 0, image, &length);
    CloseHandle(process);
    return read_path && CompareStringOrdinal(image, -1, target, -1, TRUE) == CSTR_EQUAL;
}

int wmain(int argc, wchar_t **argv)
{
    if (argc > 2 || (argc == 2 && argv[1][0] == L'\0')) {
        fputs("Usage: find_artemio [executable-path]\n", stderr);
        return 2;
    }

    wchar_t target[32768];
    if (argc == 2) {
        DWORD capacity = (DWORD)(sizeof(target) / sizeof(target[0]));
        DWORD length = GetFullPathNameW(argv[1], capacity, target, NULL);
        if (length == 0 || length >= capacity) {
            fputs("Cannot resolve executable path\n", stderr);
            return 2;
        }
    }

    /* В режиме поиска по имени достаточно снимка списка процессов. */
    HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) {
        fprintf(stderr, "Cannot list processes (Windows error %lu)\n",
                (unsigned long)GetLastError());
        return 2;
    }

    PROCESSENTRY32W entry = {0};
    entry.dwSize = sizeof(entry);
    int found = 0;
    for (BOOL have_entry = Process32FirstW(snapshot, &entry); have_entry;
         have_entry = Process32NextW(snapshot, &entry)) {
        int matches = argc == 2
            ? image_path_matches(entry.th32ProcessID, target)
            : CompareStringOrdinal(entry.szExeFile, -1, L"artemio.exe", -1, TRUE) == CSTR_EQUAL;
        if (matches) {
            printf("%lu\n", (unsigned long)entry.th32ProcessID);
            found = 1;
        }
    }
    DWORD error = GetLastError();
    CloseHandle(snapshot);
    if (error != ERROR_NO_MORE_FILES) {
        fprintf(stderr, "Cannot list processes (Windows error %lu)\n", (unsigned long)error);
        return 2;
    }
    return found ? 0 : 1;
}

#elif defined(__linux__) || defined(__APPLE__)

#include <errno.h>
#include <limits.h>
#include <string.h>

static int image_matches(const char *image, const char *target)
{
    if (target != NULL)
        return strcmp(image, target) == 0;

    const char *basename = strrchr(image, '/');
    return strcmp(basename == NULL ? image : basename + 1, "artemio") == 0;
}

#if defined(__linux__)

#include <dirent.h>
#include <unistd.h>

static int find_processes(const char *target)
{
    DIR *processes = opendir("/proc");
    if (processes == NULL) {
        perror("/proc");
        return 2;
    }

    int found = 0;
    int read_error;
    for (;;) {
        errno = 0;
        struct dirent *entry = readdir(processes);
        if (entry == NULL) {
            read_error = errno;
            break;
        }
        if (entry->d_name[strspn(entry->d_name, "0123456789")] != '\0')
            continue;

        /* /proc/<PID>/exe указывает на исполняемый файл процесса. */
        char link[sizeof(entry->d_name) + sizeof("/proc//exe")];
        snprintf(link, sizeof(link), "/proc/%s/exe", entry->d_name);
        char image[PATH_MAX];
        ssize_t length = readlink(link, image, sizeof(image));
        if (length < 0 || (size_t)length == sizeof(image))
            continue;
        image[length] = '\0';
        if (image_matches(image, target)) {
            puts(entry->d_name);
            found = 1;
        }
    }
    closedir(processes);
    if (read_error != 0) {
        errno = read_error;
        perror("/proc");
        return 2;
    }
    return found ? 0 : 1;
}

#elif defined(__APPLE__)

#include <libproc.h>

static int find_processes(const char *target)
{
    /* libproc возвращает размер списка в байтах. Список может вырасти. */
    int capacity = proc_listpids(PROC_ALL_PIDS, 0, NULL, 0);
    int used;
    pid_t *pids = NULL;
    do {
        if (capacity <= 0 || capacity > INT_MAX / 2) {
            free(pids);
            fputs("Cannot size the process list\n", stderr);
            return 2;
        }
        capacity *= 2;
        pid_t *buffer = realloc(pids, (size_t)capacity);
        if (buffer == NULL) {
            free(pids);
            perror("realloc");
            return 2;
        }
        pids = buffer;
        used = proc_listpids(PROC_ALL_PIDS, 0, pids, capacity);
    } while (used >= capacity);

    if (used <= 0) {
        free(pids);
        perror("proc_listpids");
        return 2;
    }

    /* Проверяем пути, доступные текущему пользователю. */
    int found = 0;
    for (size_t i = 0; i < (size_t)used / sizeof(*pids); ++i) {
        char image[PROC_PIDPATHINFO_MAXSIZE];
        if (pids[i] > 0 && proc_pidpath(pids[i], image, sizeof(image)) > 0 &&
            image_matches(image, target)) {
            printf("%ld\n", (long)pids[i]);
            found = 1;
        }
    }
    free(pids);
    return found ? 0 : 1;
}

#endif

int main(int argc, char **argv)
{
    if (argc > 2 || (argc == 2 && argv[1][0] == '\0')) {
        fputs("Usage: find_artemio [executable-path]\n", stderr);
        return 2;
    }

    /* Разрешаем символические ссылки в пользовательском пути. */
    char resolved[PATH_MAX];
    const char *target = NULL;
    if (argc == 2)
        target = realpath(argv[1], resolved) == NULL ? argv[1] : resolved;
    return find_processes(target);
}

#else
#error Unsupported operating system
#endif
