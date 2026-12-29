/**
 * @file src/webUI/static/js/pages/index.ts
 * @description 控制 Manager 作业并展示统一的运行状态。
 */
(async () => {
  if (typeof ManagerAuth !== 'undefined' && !await ManagerAuth.ready) {
    return;
  }
  const time = () => `[${dayjs().format('YYYY-MM-DD HH:mm:ss')}] `;
  type JobStatus = 'idle' | 'running' | 'stopping' | string;
  type CheckStatus = 'start' | 'stop';

  const authorization = (secret: string) => ({
    Authorization: `Bearer ${secret}`
  });

  async function openLog(scope: string, secret: string): Promise<void> {
    openLogPreview(scope, secret);
  }
  function getStatus(secret: string): Promise<string | false | undefined> {
    dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('gettingDailyQuestStatus')}</li>`);
    dom('#log-area li:last-child')[0].scrollIntoView();
    return axios.get('/api/jobs/dailyQuest', {
      headers: authorization(secret)
    }).then((response) => {
      console.log(response);
      if (response.status === 200) {
        const lastRunTime = response.data?.startedAt;
        const runStatus = ['running', 'stopping'].includes(response.data?.status) ? 'Running' : 'Stop';
        dom('.last-run-time').text(lastRunTime ? dayjs(lastRunTime).format('YYYY-MM-DD HH:mm:ss') : '-');
        dom('.run-status').html(`<a href="/daily-quest" target="_blank">${runStatus}</a>`);
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('getDailyQuestStatusSuccess')}</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        return runStatus;
      }
      dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('getDailyQuestStatusFailed')}(${response.status})!</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      dom('.last-run-time').text('Error');
      dom('.run-status').text('Error');
      return false as const;
    }).catch((error) => {
      dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('getDailyQuestStatusFailed')}(${error.message})！</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      dom('.last-run-time').text('Error');
      dom('.run-status').text('Error');
      console.error(error);
      return false as const;
    });
  }
  function startDailyQuest(secret: string): void {
    dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('startingDailyQuest')}</li>`);
    dom('#log-area li:last-child')[0].scrollIntoView();
    axios.post('/api/jobs/dailyQuest/start', {}, {
      headers: authorization(secret)
    }).then(async (response) => {
      if (response.status === 202) {
        const result = await statusChecker(secret, 'start');
        if (result === 'success') {
          dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('startSuccess')}</li>`);
          dom('#log-area li:last-child')[0].scrollIntoView();
        } else {
          dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('startFailed')}(${result})!</li>`);
          dom('#log-area li:last-child')[0].scrollIntoView();
        }
      } else {
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('startFailed')}(${response.status})!</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        dom('.last-run-time').text('Error');
        dom('.run-status').text('Error');
      }
      console.log(response);
    }).catch((error) => {
      dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('startFailed')}(${error.message})!</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      dom('.last-run-time').text('Error');
      dom('.run-status').text('Error');
      console.error(error);
    });
  }
  function stopDailyQuest(secret: string, stopManager = false): void {
    dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('stoppingDailyQuest')}</li>`);
    dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('stoppingDailyQuest')}`);
    axios.post('/api/jobs/dailyQuest/stop', {}, {
      headers: authorization(secret)
    }).then(async (response) => {
      if (response.status === 200) {
        const result = await statusChecker(secret, 'stop');
        if (result === 'success') {
          dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('stopSuccess')}</li>`);
          dom('#log-area li:last-child')[0].scrollIntoView();
          dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('stopSuccess')}`);
          if (stopManager) {
            stopAWAManager(secret);
          }
        } else {
          dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('stopFailed')}(${result})!</li>`);
          dom('#log-area li:last-child')[0].scrollIntoView();
          dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('stopFailed')}(${result})!`);
        }
      } else {
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('stopFailed')}(${response.status})!</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('stopFailed')}(${response.status})!`);
      }
      console.log(response);
    }).catch((error) => {
      dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('stopFailed')}(${error.message})!</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('stopFailed')}(${error.message})!`);
      console.error(error);
    });
  }
  function updateHelper(secret: string): void {
    const updateButton = dom('button.awa-helper-update');
    updateButton.prop('disabled', true);
    dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('updating')}</li>`);
    dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('updating')}`);
    axios.post('/api/manager/update', {}, {
      headers: authorization(secret)
    }).then(async (response) => {
      if (response.status === 202 && response.data?.delegated === true) {
        const message = `${time()}AWA-Manager: ${__('updateDelegated')}`;
        dom('#log-area').append(`<li>${message}</li>`);
        dom('#awa-manager-server-logs').text(message);
        updateButton.prop('disabled', false);
        return;
      }
      if (response.status === 200 || response.status === 202) {
        await sleep(10);
        const result = await managerStatusChecker('start', 1, response.data?.version);
        if (result === 'success') {
          dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('updateSuccessManager')}</li>`);
          dom('#log-area li:last-child')[0].scrollIntoView();
          dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('updateSuccessManager')}`);
        } else {
          dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('updateFailed')}(${result})!</li>`);
          dom('#log-area li:last-child')[0].scrollIntoView();
          dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('updateFailed')}(${result})!`);
        }
      } else {
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('updateFailed')}(${response.status})!</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('updateFailed')}(${response.status})!`);
      }
      console.log(response);
    }).catch((error) => {
      const status = error?.response?.status;
      const reason = error?.response?.data?.error || status || error.message;
      updateButton.prop('disabled', false);
      dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('updateFailed')}(${reason})!</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('updateFailed')}(${reason})!`);
      console.error(error);
    });
  }
  async function refreshUpdateButton(): Promise<void> {
    dom('button.awa-helper-update').hide();
    dom('#container-update').hide();
    dom('#linux-service-update').hide();
    try {
      const response = await axios.get('/api/version/latest');
      if (response.data?.updateAvailable === true) {
        if (response.data.updateMode === 'container') {
          dom('#container-update').show();
        } else if (response.data.updateMode === 'linux-service') {
          dom('#linux-service-update').show();
        } else {
          dom('button.awa-helper-update').show();
        }
      }
    } catch (error) {
      console.error(error);
    }
  }
  async function managerStatusChecker(status: CheckStatus, times = 1, expectedVersion?: string): Promise<'success' | 'error'> {
    dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('gettingManagerStatus')}</li>`);
    dom('#log-area li:last-child')[0].scrollIntoView();
    const runStatus = await axios.get('/api/health/live').then((response) => !expectedVersion ||
      String(response.data?.version).replace(/^v/i, '') === String(expectedVersion).replace(/^v/i, '')).catch(() => false);
    if (status === 'start') {
      if (runStatus) {
        return 'success';
      }
      if (times > 100) {
        return 'error';
      }
      await sleep(3);
      return await managerStatusChecker(status, times + 1, expectedVersion);
    }
    if (status === 'stop') {
      if (!runStatus) {
        return 'success';
      }
      if (times > 10) {
        return 'error';
      }
      await sleep(3);
      return await managerStatusChecker(status, times + 1);
    }
    return 'error';
  }
  function stopAWAManager(secret: string): void {
    dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('stoppingManager')}</li>`);
    dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('stoppingManager')}`);
    axios.post('/api/manager/shutdown', {}, {
      headers: authorization(secret)
    }).then(async (response) => {
      const result = await managerStatusChecker('stop');
      if (result === 'success') {
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('managerStopped')}</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('managerStopped')}`);
      } else {
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('stopManagerFailed')}(${result})!</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('managerStopped')}(${result})!`);
      }
      console.log(response);
    }).catch(async (error) => {
      const result = await managerStatusChecker('stop');
      if (result === 'success') {
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('managerStopped')}</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('managerStopped')}`);
      } else {
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('stopManagerFailed')}(${error.message})!</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('managerStopped')}(${error.message})!`);
      }
      console.error(error);
    });
  }

  let achievementStatus: JobStatus = 'idle';
  let savingAchievements = false;
  function updateAchievementControls(status: JobStatus): void {
    achievementStatus = status;
    const running = status === 'running';
    const stopping = status === 'stopping';
    dom('.awa-achievement-start')
      .prop('disabled', running || stopping || savingAchievements)
      .toggleClass('disabled', running || stopping || savingAchievements);
    dom('.awa-achievement-stop')
      .prop('disabled', !running)
      .toggleClass('disabled', !running);
  }

  /** 开关只改变下次运行的成就列表，与定时调度开关相互独立。 */
  function initAchievementTargets(secret: string): void {
    const url = '/api/achievement/targets';
    const options = {
      headers: authorization(secret),
      timeout: 10000
    };
    const fields = document.querySelector<HTMLFieldSetElement>('#achievement-fields')!;
    const list = document.querySelector<HTMLElement>('#achievement-targets')!;
    const count = document.querySelector<HTMLElement>('#achievement-count')!;
    const feedback = document.querySelector<HTMLElement>('#achievement-feedback')!;
    const retry = document.querySelector<HTMLButtonElement>('#achievement-retry')!;
    const defaults = document.querySelector<HTMLButtonElement>('#achievement-defaults')!;
    const clear = document.querySelector<HTMLButtonElement>('#achievement-clear')!;
    const switches = new Map<string, HTMLInputElement>();
    let saved: string[] = [];
    let initial: string[] = [];

    function display(targets: string[]): void {
      switches.forEach((input, key) => {
        input.checked = targets.includes(key);
      });
      count.textContent = `${targets.length} / ${switches.size}`;
      clear.disabled = !targets.length;
      defaults.disabled = targets.length === initial.length && initial.every((key) => targets.includes(key));
    }
    async function save(targets: string[], changedTarget?: string): Promise<void> {
      savingAchievements = true;
      fields.disabled = true;
      updateAchievementControls(achievementStatus);
      display(targets);
      feedback.classList.remove('error');
      feedback.textContent = __('achievementSaving');
      try {
        const response = await axios.put<{ targets: string[] }>(url, {
          targets,
          changedTarget
        }, options);
        saved = response.data.targets;
        display(saved);
        feedback.textContent = __(saved.length ? 'achievementSaved' : 'achievementNoneEnabled');
      } catch {
        display(saved);
        feedback.classList.add('error');
        feedback.textContent = __('achievementSaveFailed');
      } finally {
        fields.disabled = false;
        savingAchievements = false;
        updateAchievementControls(achievementStatus);
      }
    }
    async function load(): Promise<void> {
      retry.hidden = true;
      feedback.classList.remove('error');
      feedback.textContent = __('achievementLoading');
      try {
        const {
          data
        } = await axios.get<{ catalog: Record<string, string>; defaults: string[]; targets: string[] }>(url, options);
        initial = data.defaults;
        saved = data.targets;
        switches.clear();
        list.replaceChildren();
        for (const [key, description] of Object.entries(data.catalog)) {
          const label = document.createElement('label');
          label.className = 'achievement-option';
          const text = document.createElement('span');
          text.textContent = description;
          if (lang === 'zh') {
            const original = document.createElement('small');
            original.textContent = description;
            text.textContent = __(`achievementTarget_${key}`);
            text.append(original);
          }
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.setAttribute('role', 'switch');
          input.value = key;
          switches.set(key, input);
          label.append(text, input);
          list.append(label);
        }
        display(saved);
        fields.disabled = false;
        feedback.textContent = saved.length ? '' : __('achievementNoneEnabled');
      } catch {
        feedback.classList.add('error');
        feedback.textContent = __('achievementLoadFailed');
        retry.hidden = false;
      }
    }
    // 仅在可能发生自动关闭时同步后台变化。忽略在用户保存之前发出的旧请求。
    async function syncTargets(): Promise<void> {
      if (document.hidden || savingAchievements || !saved.includes('enterGameVault')) {
        return;
      }
      const previous = saved;
      try {
        const response = await axios.get<{ targets: string[] }>(url, options);
        if (previous === saved && !savingAchievements) {
          saved = response.data.targets;
          display(saved);
          if (!saved.includes('enterGameVault')) {
            feedback.textContent = saved.length ? '' : __('achievementNoneEnabled');
          }
        }
      } catch {
        // 网络恢复后再同步，保留当前可用的开关。
      }
    }
    document.addEventListener('visibilitychange', syncTargets);
    window.setInterval(syncTargets, 60000);
    list.addEventListener('change', (event) => {
      if (!(event.target instanceof HTMLInputElement)) {
        return;
      }
      const selected = Array.from(switches.keys()).filter((key) => switches.get(key)?.checked);
      void save(selected, event.target.value);
    });
    defaults.addEventListener('click', () => void save(initial));
    clear.addEventListener('click', () => void save([]));
    retry.addEventListener('click', load);
    void load();
  }
  async function refreshAchievementStatus(secret: string): Promise<void> {
    try {
      const response = await axios.get('/api/jobs/achievement', {
        headers: {
          Authorization: `Bearer ${secret}`
        }
      });
      updateAchievementControls(response.data?.status);
    } catch (error) {
      console.error(error);
    }
  }
  function startAchievement(secret: string): void {
    dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('startingAchievement')}</li>`);
    dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('startingAchievement')}`);
    axios.post('/api/jobs/achievement/start', {}, {
      headers: authorization(secret)
    }).then(async (response) => {
      if (response.status === 202) {
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('achievementStarted')}</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('achievementStarted')}`);
        updateAchievementControls('running');
      } else {
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('achievementStartFailed')}(${response.data})!</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('achievementStartFailed')}(${response.data})!`);
      }
      console.log(response);
    }).catch(async (error) => {
      dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('achievementStartFailed')}(${error.message})!</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('achievementStartFailed')}(${error.message})!`);
      console.error(error);
    });
  }
  function stopAchievement(secret: string): void {
    dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('stoppingAchievement')}</li>`);
    dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('stoppingAchievement')}`);
    axios.post('/api/jobs/achievement/stop', {}, {
      headers: authorization(secret)
    }).then(async (response) => {
      if (response.data?.status === 'success') {
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('achievementStopped')}</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('achievementStopped')}`);
        updateAchievementControls('idle');
      } else {
        dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('achievementStopFailed')}(${response.data})!</li>`);
        dom('#log-area li:last-child')[0].scrollIntoView();
        dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('achievementStopFailed')}(${response.data})!`);
      }
      console.log(response);
    }).catch(async (error) => {
      dom('#log-area').append(`<li>${time()}AWA-Manager: ${__('achievementStopFailed')}(${error.message})!</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      dom('#awa-manager-server-logs').text(`${time()}AWA-Manager: ${__('achievementStopFailed')}(${error.message})!`);
      console.error(error);
    });
  }

  const sleep = (seconds: number): Promise<boolean> => new Promise((resolve) => {
    const timeout = setTimeout(() => {
      clearTimeout(timeout);
      resolve(true);
    }, seconds * 1000);
  });
  async function statusChecker(secret: string, status: CheckStatus, times = 1): Promise<'success' | 'timeout' | 'error'> {
    const runStatus = await getStatus(secret);
    if (status === 'start') {
      if (runStatus === 'Running') {
        return 'success';
      }
      if (times > 30) {
        return 'timeout';
      }
      await sleep(3);
      return await statusChecker(secret, status, times + 1);
    }
    if (status === 'stop') {
      if (runStatus === 'Stop') {
        return 'success';
      }
      if (times > 30) {
        return 'timeout';
      }
      await sleep(3);
      return await statusChecker(secret, status, times + 1);
    }
    return 'error';
  }
  const managerServerSecret = sessionStorage.getItem('managerServerSecret') || localStorage.getItem('managerServerSecret');
  dom('button.awa-helper-config').click(() => {
    window.open('/settings', '_target');
  });
  dom('button.refresh-status').click(() => {
    if (!managerServerSecret) {
      dom('#log-area').append(`<li>${time()}${__('setManagerSecretNotice')}</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      return;
    }
    getStatus(managerServerSecret);
  });
  dom('button.daily-quest-start').click(() => {
    if (!managerServerSecret) {
      dom('#log-area').append(`<li>${time()}${__('setManagerSecretNotice')}</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      return;
    }
    startDailyQuest(managerServerSecret);
  });
  dom('button.daily-quest-stop').click(() => {
    if (!managerServerSecret) {
      dom('#log-area').append(`<li>${time()}${__('setManagerSecretNotice')}</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      return;
    }
    stopDailyQuest(managerServerSecret);
  });
  dom('button.awa-helper-update').click(() => {
    if (!managerServerSecret) {
      dom('#log-area').append(`<li>${time()}${__('setManagerSecretNotice')}</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      return;
    }
    updateHelper(managerServerSecret);
  });
  void refreshUpdateButton();

  dom('button.awa-achievement-start').click(() => {
    if (!managerServerSecret) {
      dom('#log-area').append(`<li>${time()}${__('setManagerSecretNotice')}</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      return;
    }
    startAchievement(managerServerSecret);
  });
  dom('button.awa-achievement-stop').click(() => {
    if (!managerServerSecret) {
      dom('#log-area').append(`<li>${time()}${__('setManagerSecretNotice')}</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      return;
    }
    stopAchievement(managerServerSecret);
  });
  dom('button.awa-achievement-logs').click(async () => {
    if (!managerServerSecret) {
      dom('#log-area').append(`<li>${time()}${__('setManagerSecretNotice')}</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      return;
    }
    await openLog('achievement', managerServerSecret);
  });

  dom('button.awa-manager-stop').click(() => {
    if (!managerServerSecret) {
      dom('#log-area').append(`<li>${time()}${__('setManagerSecretNotice')}</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      return;
    }
    stopDailyQuest(managerServerSecret, true);
  });

  dom('a.run-logs, button.daily-quest-logs').click(async () => {
    if (!managerServerSecret) {
      dom('#log-area').append(`<li>${time()}${__('setManagerSecretNotice')}</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      return;
    }
    await openLog('dailyQuest', managerServerSecret);
  });

  dom('button.manager-logs').click(async () => {
    if (!managerServerSecret) {
      dom('#log-area').append(`<li>${time()}${__('setManagerSecretNotice')}</li>`);
      dom('#log-area li:last-child')[0].scrollIntoView();
      return;
    }
    await openLog('manager', managerServerSecret);
  });

  dom('button.install-user-js').click(() => {
    window.open('https://github.com/HCLonely/AWA-Helper/raw/main/TM_UserScript/AWA-Manager.user.js', '_blank');
  });

  dom('#log-area').append(`<li id="user-js-not-installed">${time()}${__('userJsNotInstalled')}</li>`);
  dom('#log-area li:last-child')[0].scrollIntoView();

  if (managerServerSecret) {
    getStatus(managerServerSecret);
    refreshAchievementStatus(managerServerSecret);
    initAchievementTargets(managerServerSecret);
  }
})();
