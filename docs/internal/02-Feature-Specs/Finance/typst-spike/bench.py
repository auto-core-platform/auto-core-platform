import sys,subprocess as sp,psutil,time,win32job as j,win32api as api,win32con as wc,os
job=j.CreateJobObject(None,'')
info=j.QueryInformationJobObject(job,j.JobObjectExtendedLimitInformation)
info['BasicLimitInformation']['LimitFlags']=j.JOB_OBJECT_LIMIT_JOB_MEMORY|j.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
info['JobMemoryLimit']=512*1024**2
j.SetInformationJobObject(job,j.JobObjectExtendedLimitInformation,info)
psutil.Process().cpu_affinity([0])
t=time.perf_counter()
p=sp.Popen(sys.argv[1:],stdin=sp.PIPE)
j.AssignProcessToJobObject(job,api.OpenProcess(wc.PROCESS_ALL_ACCESS,False,p.pid))
p.wait(timeout=15 if "compile" in sys.argv else 120)
print('wall ms, peak committed MiB, exit:',round((time.perf_counter()-t)*1000),round(j.QueryInformationJobObject(job,j.JobObjectExtendedLimitInformation)['PeakJobMemoryUsed']/2**20,2),p.returncode,file=sys.stderr)
sys.exit(p.returncode)
